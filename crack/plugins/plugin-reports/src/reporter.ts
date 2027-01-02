// Decides what to report and when, and leaves the sending to `send`. An error or an opened screen is
// stored before it is sent, so one from just before the app closed, or without a connection, goes out at
// the next launch. Reports go under the signed-in user's ID. The last one is stored, for reports from
// before Crack knows the user, and until somebody signs in nothing is sent. Each report also has a
// random ID of the install, and the ID of the launch it is from, which starts with a report of its own.
import { v4 as uuid } from '@lukeed/uuid/secure';
import { uid } from 'uid/single';
import type { StoredDocuments } from '../../lib/documents.ts';
import { errorMessage, isRecord } from '../../lib/util.ts';
import type { Environment } from './environment.ts';
import { errorReportOf } from './exception.ts';
import type { ErrorReport, Thrown } from './exception.ts';

/** How many errors and opened screens wait to be sent, the newest ones. */
const MAX_WAITING = 100;
/** The document that holds them, named when it held only errors. */
const WAITING = 'errors';

interface ReportBase {
  id: string;
  /** The ID of the user it happened to, or undefined when none was known yet. */
  user?: string;
  time: string;
  /** The version of the patches file it is about. */
  version: string;
  /** The ID of the launch it is from, or undefined in one stored before launches had IDs. */
  session?: string;
  /** What that launch ran on, or undefined in one stored before reports had it. */
  environment?: Environment;
}

/** That the app started. */
interface StartReport extends ReportBase {
  kind: 'start';
}

interface UsageReport extends ReportBase {
  kind: 'usage';
  /** The IDs of the plugins that run, and of those that failed. */
  running: Array<string>;
  failed: Array<string>;
}

interface ScreenReport extends ReportBase {
  kind: 'screen';
  plugin: string;
  /** The name it is registered under, "<plugin id>/<screen>". */
  screen: string;
}

interface ThrownReport extends ReportBase {
  kind: 'error';
  error: ErrorReport;
}

/** What is stored until it is sent. */
type WaitingReport = StartReport | ScreenReport | ThrownReport;

type Report = UsageReport | WaitingReport;

/** A report as it is sent: with its user, and the random ID of the install. */
export type AddressedReport = Report & { user: string; install: string };

/** Resolves once the reports were taken or refused for good, and rejects when they can be sent again. */
export type Send = (reports: Array<AddressedReport>) => Promise<void>;

const isWaiting = (value: unknown): value is WaitingReport =>
  isRecord(value) &&
  typeof value.id === 'string' &&
  (value.kind === 'start' ||
    value.kind === 'screen' ||
    (value.kind === 'error' && isRecord(value.error)));

export function createReporter(deps: {
  documents: StoredDocuments;
  send: Send;
  version: string;
  /** The ID of this launch. */
  session: string;
  environment: Environment;
  /** The IDs of the plugins the patches file ships, the only ones a report names. */
  shipped: ReadonlySet<string>;
  warn: (message: string) => void;
}) {
  const { documents, send, version, session, environment, shipped, warn } = deps;
  const seen = new Set<string>();
  let waiting: Array<WaitingReport> = [];
  /** The ID of the user who is signed in, or else of the last one who was. */
  let user: string | undefined;
  let signedInId: string | undefined;
  let signedIn = false;
  let started = false;
  let sending = false;

  const stored = Promise.all([documents.read(WAITING), documents.read('user')])
    .then(([text, lastUser]) => {
      user = lastUser ?? undefined;
      const earlier: unknown = text == null ? [] : JSON.parse(text);
      waiting = [...(Array.isArray(earlier) ? earlier.filter(isWaiting) : []), ...waiting].slice(
        -MAX_WAITING,
      );
    })
    .catch((error: unknown) => warn(`Cannot read the waiting reports: ${errorMessage(error)}`));

  const saveWaiting = () =>
    stored.then(() =>
      waiting.length
        ? documents.write(WAITING, JSON.stringify(waiting))
        : documents.remove(WAITING),
    );

  const reportBase = (): ReportBase => ({
    id: uuid(),
    user,
    time: new Date().toISOString(),
    version,
    session,
    environment,
  });

  let installId: Promise<string> | undefined;

  async function readInstallId(): Promise<string> {
    const known = await documents.read('install-id');
    if (known != null) {
      return known;
    }
    const made = uid();
    await documents.write('install-id', made);
    return made;
  }

  async function deliver(reports: Array<Report>, to: string): Promise<void> {
    const install = await (installId ??= readInstallId());
    await send(reports.map((report) => ({ ...report, user: report.user ?? to, install })));
  }

  async function sendWaiting(): Promise<void> {
    await stored;
    if (!started || sending || user === undefined) {
      return;
    }
    sending = true;
    try {
      while (waiting.length) {
        const batch = waiting;
        await deliver(batch, user);
        waiting = waiting.filter((report) => !batch.includes(report));
        await saveWaiting();
      }
    } catch (error) {
      warn(`Cannot send the waiting reports: ${errorMessage(error)}`);
    } finally {
      sending = false;
    }
  }

  /** Resolves once the report is stored, and then sends it. */
  function enqueue(report: WaitingReport): Promise<void> {
    waiting = [...waiting, report].slice(-MAX_WAITING);
    const saved = saveWaiting().catch((error: unknown) =>
      warn(`Cannot store a report: ${errorMessage(error)}`),
    );
    void saved.then(sendWaiting);
    return saved;
  }

  async function sendUsage(): Promise<void> {
    if (!started || !signedIn || user === undefined) {
      return;
    }
    const today = `${user} ${new Date().toISOString().slice(0, 10)} ${version}`;
    if ((await documents.read('reported-on')) === today) {
      return;
    }
    const plugins = palace.plugins.list().filter(({ id }) => shipped.has(id));
    const ids = (stopped: boolean) =>
      plugins.filter((plugin) => plugin.stopped === stopped).map(({ id }) => id);
    await deliver(
      [{ ...reportBase(), kind: 'usage', running: ids(false), failed: ids(true) }],
      user,
    );
    await documents.write('reported-on', today);
  }

  const sendAll = () => {
    sendUsage().catch((error: unknown) =>
      warn(`Cannot report plugin usage: ${errorMessage(error)}`),
    );
    void sendWaiting();
  };

  void stored.then(() => enqueue({ ...reportBase(), kind: 'start' }));

  return {
    /** Reports under the user with this ID from now on. */
    async signIn(id: string): Promise<void> {
      if (id === signedInId) {
        return;
      }
      signedInId = id;
      try {
        await stored;
        if (id !== signedInId) {
          return;
        }
        user = id;
        signedIn = true;
        sendAll();
        await documents.write('user', id);
      } catch (error) {
        warn(`Cannot store the user: ${errorMessage(error)}`);
      }
    },
    /**
     * Reports an error of a shipped plugin, each only once a launch, since a hook can fail on every
     * call. Resolves once it is stored, and answers undefined for an error it leaves out.
     */
    capture(thrown: Thrown): Promise<void> | undefined {
      const error = errorReportOf(thrown, shipped);
      if (!error || seen.has(error.fingerprint)) {
        return undefined;
      }
      seen.add(error.fingerprint);
      return enqueue({ ...reportBase(), kind: 'error', error });
    },
    /** Reports that the screen `name`, "<plugin id>/<screen>", opened, unless its plugin is not shipped. */
    screenOpened(name: string): void {
      const [plugin] = name.split('/');
      if (shipped.has(plugin)) {
        void enqueue({ ...reportBase(), kind: 'screen', plugin, screen: name });
      }
    },
    /** Sends what waits, now that the app has `fetch` and every plugin has run its last stage. */
    start() {
      started = true;
      sendAll();
    },
  };
}
