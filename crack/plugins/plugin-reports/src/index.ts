// Reports to PostHog each start of the app, which plugins of the patches file run in this build, at most
// once a day for each version of the file, each opening of a screen of theirs, and the errors in their
// code. A report names the user by their ID, which the PostHog project hashes, and the install by a
// random one, says what the app runs on (environment.ts), and holds nothing else about them, the device,
// or their chats (exception.ts says what an error's holds).
//
// build.mjs puts in the project's token, without which the plugin does nothing, the version of the
// patches file, and the IDs of the plugins it ships. A plugin with another ID, such as one the user
// installed from a URL, is the user's own business and is left out.
//
// Errors come from three places:
//   - palace.errors: what Palace caught in a plugin's stage, hook, or callback.
//   - ExceptionsManager.handleException (module 176), where React Native takes every error that
//     nobody caught and every one a component threw while it rendered.
//   - Hermes's tracker of promises that reject with nobody listening, which a release build leaves off.
import type { StoreApi } from 'zustand';
import { pluginDocuments } from '../../lib/documents.ts';
import { defines } from '../../lib/modules.ts';
import { isFunction, sleep } from '../../lib/util.ts';
import { readEnvironment } from './environment.ts';
import type { Thrown } from './exception.ts';
import { migrations } from './migrations.ts';
import { postHog, sessionId } from './posthog.ts';
import { createReporter } from './reporter.ts';

declare const POSTHOG_PROJECT_TOKEN: string;
declare const PATCHES_VERSION: string;
declare const PLUGIN_IDS: Array<string>;

/** How long an error that closes the app waits to be stored first. */
const STORE_MS = 1000;

interface ExceptionsManager {
  handleException: (error: unknown, isFatal: boolean) => void;
}

/** The signed-in user (module 1725), or null until Crack's server has answered who it is. */
type CurrentUserStore = StoreApi<{ currentUser: { id: string } | null }>;

/** What a release build of Hermes has of the tracker React Native's development builds use. */
interface PromiseTracker {
  enablePromiseRejectionTracker?: (options: {
    allRejections: boolean;
    onUnhandled: (id: number, error: unknown) => void;
  }) => void;
}

let reporter: ReturnType<typeof createReporter> | undefined;

palace.plugin({
  id: 'plugin-reports',
  name: 'Plugin usage and error reports',

  preInit({ db, logger, onCleanup }) {
    if (!POSTHOG_PROJECT_TOKEN) {
      return;
    }
    const warn = (message: string) => logger.warn(message);
    const made = createReporter({
      documents: pluginDocuments(db, migrations),
      send: postHog(POSTHOG_PROJECT_TOKEN, warn),
      version: PATCHES_VERSION,
      session: sessionId(),
      environment: readEnvironment(warn),
      shipped: new Set(PLUGIN_IDS),
      warn,
    });
    reporter = made;
    const capture = (thrown: Thrown) => made.capture(thrown);

    onCleanup(
      palace.errors.onError(({ error, where, plugin }) => {
        void capture({ error, where, plugin, handled: true });
      }),
    );

    onCleanup(
      palace.patcher.after(palace.screens, 'open', (opened, [name]) => {
        if (opened) {
          made.screenOpened(name);
        }
      }),
    );

    onCleanup(
      palace.modules.getModules(
        defines<ExceptionsManager>({
          handleException: isFunction,
          unstable_setExceptionDecorator: isFunction,
        }),
        (manager) =>
          onCleanup(
            palace.patcher.instead(manager, 'handleException', function (args, original) {
              const [error, fatal] = args;
              const stored = capture({ error, where: 'uncaught', handled: false, fatal });
              if (!fatal || !stored) {
                return original.apply(this, args);
              }
              // React Native closes the app over this error, so it waits until the error is stored.
              void Promise.race([stored, sleep(STORE_MS)]).then(() => original.apply(this, args));
              return undefined;
            }),
          ),
        { max: 1 },
      ),
    );

    onCleanup(
      palace.modules.getModules(
        palace.modules.withProps<{ useCurrentUserStore: CurrentUserStore }>('useCurrentUserStore'),
        ({ useCurrentUserStore: users }) => {
          const identify = () => {
            const id = users.getState().currentUser?.id;
            if (id) {
              void made.signIn(id);
            }
          };
          onCleanup(users.subscribe(identify));
          identify();
        },
        { max: 1 },
      ),
    );

    const hermes: PromiseTracker | null = HermesInternal;
    hermes?.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, error) =>
        void capture({ error, where: 'unhandled rejection', handled: false }),
    });
  },

  start() {
    reporter?.start();
  },
});
