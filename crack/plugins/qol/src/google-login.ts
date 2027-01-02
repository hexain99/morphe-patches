// Signs in with Google on Google's web page, in place of Google Play services.
//
// Google Play services gives an app a token only when the app is signed with a key its developer
// registered with Google, which a patched app is not. Crack says nothing when that fails.
//
// In Crack:
//   - SSOScreen (module 11289) is a web view on the login page, login.wrtn.ai. The page's Google button
//     posts `crack_google_login` to the app with the `callback_url` that takes Google Play services'
//     token. Outside the app the button goes to the login server's /v2/authorize instead, which leads
//     through Google's web page and back to the login page.
//   - The login page hands the session to the app the same way after either, as after a Kakao login.
//   - The login screen's own Google button, which Crack shows to some users, opens SSOScreen on
//     /v2/authorize already.
import type { ReactElement } from 'react';
import { cloneElement, replaceElement, wrapFunction } from '../../lib/react.ts';
import type { AnyElement } from '../../lib/react.ts';
import { isFunction, isRecord } from '../../lib/util.ts';

const TOKEN_CALLBACK = /^(https:\/\/.+)\/v2\/google\/sdk\/callback$/;

interface LoginWebView {
  ref: { current: { injectJavaScript(script: string): void } | null };
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

function isLoginWebView(element: AnyElement): element is ReactElement<LoginWebView> & AnyElement {
  return isFunction(element.props.onMessage) && isRecord(element.props.ref);
}

/** The web login that stands in for the login a message of the page asks for, if it asks for Google's. */
function webLogin(data: string): string | undefined {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return undefined;
  }
  const args = isRecord(message) && isRecord(message.body) ? message.body.args : undefined;
  if (!Array.isArray(args) || args[0] !== 'crack_google_login' || !isRecord(args[1])) {
    return undefined;
  }
  const server = TOKEN_CALLBACK.exec(String(args[1].callback_url))?.[1];
  return server && `${server}/v2/authorize?provider=google&service_type=crack&webview=true`;
}

export function installGoogleLogin({ onCleanup }: PalacePluginApi) {
  onCleanup(
    wrapFunction('SSOScreen', (SSOScreen) => {
      return function WebGoogleLoginScreen(props: object) {
        const screen = SSOScreen(props);
        return (
          replaceElement(screen, isLoginWebView, (element) => {
            if (!isLoginWebView(element)) {
              return element;
            }
            const { ref, onMessage } = element.props;
            return cloneElement(element, {
              onMessage(event: Parameters<typeof onMessage>[0]) {
                const url = webLogin(event.nativeEvent.data);
                if (url && ref.current) {
                  ref.current.injectJavaScript(`location.href = ${JSON.stringify(url)}; true;`);
                } else {
                  onMessage(event);
                }
              },
            });
          }) ?? screen
        );
      };
    }),
  );
}
