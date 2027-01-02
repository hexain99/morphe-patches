// Sends reports to PostHog's capture API. Everything PostHog asks of a report is here: its endpoint and
// headers, its events and their properties, and which of its answers mean to try again.
import { v4 as uuid } from '@lukeed/uuid/secure';
import { timeoutSignal } from '../../lib/timeout.ts';
import type { ErrorReport, Frame } from './exception.ts';
import type { AddressedReport, Send } from './reporter.ts';

/** PostHog's US Cloud, which stores the sender's IP address unless the project is set to discard it. */
const CAPTURE_URL = 'https://us.i.posthog.com/i/v1/analytics/events';
const TIMEOUT_MS = 15_000;

/**
 * A script of ours has a source map, which PostHog looks up by this chunk ID (build.mjs). It shows any
 * other frame as it is.
 */
const frameOf = ({ function: name, file, address, ours }: Frame, version: string) => ({
  function: name,
  filename: file,
  colno: address,
  in_app: ours,
  ...(ours
    ? { platform: 'hermes', chunk_id: `${version}/${file}` }
    : { platform: 'custom', lang: 'javascript', resolved: true }),
});

const exceptionProperties = (error: ErrorReport, version: string) => ({
  $exception_list: [
    {
      type: error.type,
      value: error.message,
      mechanism: { handled: error.handled, synthetic: false },
      // PostHog lists the innermost frame last.
      stacktrace: {
        type: 'raw',
        frames: error.frames.map((frame) => frameOf(frame, version)).reverse(),
      },
    },
  ],
  $exception_fingerprint: error.fingerprint,
  $exception_level: error.fatal ? 'fatal' : 'error',
  plugin: error.plugin,
  where: error.where,
});

/**
 * An ID for a launch. PostHog counts a `$session_id` as a session only when it is a version 7 UUID, which
 * starts with the time.
 */
export function sessionId(): string {
  const time = Date.now().toString(16).padStart(12, '0');
  return `${time.slice(0, 8)}-${time.slice(8)}-7${uuid().slice(15)}`;
}

function eventAndProperties(report: AddressedReport): [string, Record<string, unknown>] {
  switch (report.kind) {
    case 'start':
      return ['app_started', {}];
    case 'usage':
      return [
        'plugins_running',
        {
          plugins: report.running,
          failed_plugins: report.failed,
          $set: { patches_version: report.version },
        },
      ];
    case 'screen':
      return ['plugin_screen_opened', { plugin: report.plugin, screen: report.screen }];
    case 'error':
      return ['$exception', exceptionProperties(report.error, report.version)];
  }
}

function eventOf(report: AddressedReport) {
  const [event, properties] = eventAndProperties(report);
  return {
    event,
    uuid: report.id,
    distinct_id: report.user,
    timestamp: report.time,
    properties: {
      ...properties,
      patches_version: report.version,
      // To PostHog, the app is what its project is about: the patches, not Crack.
      $app_version: report.version,
      install_id: report.install,
      $session_id: report.session,
      crack_version: report.environment?.crackVersion,
      js_bundle_id: report.environment?.bundleId,
      $os_version: report.environment?.osVersion,
      abi: report.environment?.abi,
      $geoip_disable: true,
    },
    options: { process_person_profile: true },
  };
}

/** Sends to the project with this token. */
export function postHog(token: string, warn: (message: string) => void): Send {
  return async (reports) => {
    const now = new Date().toISOString();
    const { ok, status } = await fetch(CAPTURE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'PostHog-Sdk-Info': 'palace-plugin-reports/1',
        'PostHog-Request-Id': uuid(),
        'PostHog-Attempt': '1',
        'PostHog-Request-Timestamp': now,
      },
      body: JSON.stringify({ created_at: now, batch: reports.map(eventOf) }),
      signal: timeoutSignal(TIMEOUT_MS),
    });
    if (status >= 500 || [404, 408, 429].includes(status)) {
      throw new Error(`PostHog answered ${status}`);
    }
    if (!ok) {
      warn(`PostHog refused a report: ${status}`);
    }
  };
}
