// The plugin's settings: a row "AI 연결 설정" among the rows of Crack's own settings list, which
// opens a screen that lists the credentials, where the user adds, names, edits, and
// removes them. It is the only place they are edited; a plugin that calls a model only stores which
// credential it uses. A Crack whose components cannot be found gets no row, and its settings list
// stays as it is.
import { crack } from '../../lib/crack.ts';
import { ButtonRow, LinkRow, Note, Section, SelectRow, TextRow } from '../../lib/kit.tsx';
import { Fragment, h, native, type Node, useEffect, useState } from '../../lib/react.ts';
import { defineScreen, type Navigation, ScreenPage } from '../../lib/screen.tsx';
import { registerSettingRow } from '../../lib/setting-list.ts';
import type { AiStore } from './ai.ts';
import type { Authorization, QuotaReading } from './antigravity.ts';
import type { DeviceCode } from './codex.ts';
import { type Credential, credentialLabel, missingCredential, type Provider, PROVIDER_OPTIONS, providerLabel, SETTINGS_TITLE } from './credentials.ts';
import { type CredentialField, credentialFields, withField } from './fields.ts';
import { type CustomModel, customModelLabel, providerModelIds } from './models.ts';
import type { OpenRouterAuthorization } from './openrouter.ts';
import { errorMessage } from '../../lib/util.ts';

function FieldRow(props: { ai: AiStore; credential: Credential; field: CredentialField }) {
  const { ai, credential, field } = props;
  const value = credential[field.key];
  // Every edit is stored, so nothing typed is lost when the screen closes.
  const onChange = (next: string) => ai.change(withField(credential, field.key, next));
  return field.kind === 'select' ? (
    <SelectRow label={field.label} desc={field.desc} options={field.options} value={value} onChange={onChange} />
  ) : (
    <TextRow label={field.label} desc={field.desc} placeholder={field.placeholder} secret={field.secret} multiline={field.multiline} value={value} onChange={onChange} />
  );
}

/**
 * A ChatGPT credential's sign-in: who it is signed in as, and the button that signs it in. While
 * signing in it shows the one-time code and opens the page to enter it at, as `codex login
 * --device-auth` prints them. Closing the screen stops waiting for the code.
 */
function CodexLogin(props: { ai: AiStore; credential: Credential; children?: Node }) {
  const { ai, credential } = props;
  const { Button, Typo } = crack();
  const { Linking } = native();
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [busy, setBusy] = useState<(() => void) | null>(null);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  // Leaving the screen stops the wait.
  useEffect(() => () => busy?.(), [busy]);

  async function signIn() {
    const login = new AbortController();
    const { signal } = login;
    setBusy(() => () => login.abort());
    setResult(null);
    try {
      await ai.codexLogin(credential.id, setCode, signal);
      setResult({ text: '로그인 완료.', ok: true });
    } catch (error) {
      // A cancelled sign-in was reset by cancel(), and another may have started since.
      if (signal.aborted) return;
      setResult({ text: `로그인 실패: ${error instanceof Error ? error.message : String(error)}`, ok: false });
    }
    setCode(null);
    setBusy(null);
  }

  function cancel() {
    busy?.();
    setCode(null);
    setBusy(null);
  }

  return (
    <Fragment>
      <Note text={credential.refreshToken ? `로그인됨: ${credential.email || 'ChatGPT 계정'}` : 'ChatGPT 계정으로 로그인하면 구독에 포함된 Codex 사용량으로 GPT 모델을 호출함. API 키는 필요 없음.'} />
      {code ? (
        <Fragment>
          <Note text={`1. 아래 버튼으로 ${code.verificationUrl} 을(를) 열고 ChatGPT에 로그인할 것.\n2. 이 코드를 입력할 것 (15분 안에):`} />
          <Typo size="lg" weight="bold" accessibilityLabel="로그인 코드">
            {code.userCode}
          </Typo>
          <Note text="이 앱에서 시작한 로그인일 때만 입력할 것. 다른 사람이나 사이트가 준 코드라면 취소할 것." />
        </Fragment>
      ) : null}
      {result ? <Note text={result.text} tone={result.ok ? 'ok' : 'error'} /> : null}
      <ButtonRow>
        {code ? <Button label="로그인 페이지 열기" size="small" onPress={() => void Linking.openURL(code.verificationUrl)} /> : null}
        {busy ? (
          <Button label="취소" variant="outline" size="small" onPress={cancel} />
        ) : (
          <Button label={credential.refreshToken ? '다시 로그인' : 'ChatGPT 로그인'} size="small" onPress={() => void signIn()} />
        )}
        {props.children}
      </ButtonRow>
    </Fragment>
  );
}

const POOLS: Partial<Record<string, string>> = { gemini: 'Gemini', 'non-gemini': 'Claude·GPT-OSS', 'gemini-argon': 'Argon' };

/** "2시간 5분 뒤 초기화", or nothing for a time that is unknown or past. */
function resetsIn(resetTime: string | undefined, now: number): string {
  const minutes = Math.ceil((Date.parse(resetTime || '') - now) / 60000);
  if (!(minutes > 0)) return '';
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  const left = days ? `${days}일 ${hours}시간` : hours ? `${hours}시간 ${rest}분` : `${rest}분`;
  return ` (${left} 뒤 초기화)`;
}

/** A pool's window, such as "Gemini 5시간: 82% 남음 (2시간 5분 뒤 초기화)". */
export function quotaLine(reading: QuotaReading, now = Date.now()): string {
  return `${POOLS[reading.pool] || reading.pool} ${reading.window === 'weekly' ? '주간' : '5시간'}: ${Math.floor(reading.remaining * 100)}% 남음${resetsIn(reading.resetTime, now)}`;
}

/** What remains of one window as a bar under its line, turning yellow below a fifth and red below 5%. */
function QuotaBar(props: { reading: QuotaReading }) {
  const { View } = crack();
  const { remaining } = props.reading;
  const line = quotaLine(props.reading);
  return (
    <View gap={4}>
      <Note text={line} />
      <View accessibilityLabel={line} height={6} rounded={3} bg="border" style={{ overflow: 'hidden' }}>
        <View height={6} rounded={3} width={`${Math.max(0, Math.min(1, remaining)) * 100}%`} bg={remaining < 0.05 ? 'destructive' : remaining < 0.2 ? 'yellowStroke' : 'green'} />
      </View>
    </View>
  );
}

/**
 * What remains of a signed-in Antigravity account's quota, read when the section shows and again on
 * request. Antigravity reports it as a share of each pool's 5-hour and weekly quota, not in tokens.
 */
function AntigravityQuota(props: { ai: AiStore; credential: Credential }) {
  const { ai, credential } = props;
  const { Button, View } = crack();
  const [reading, setReading] = useState<{ readings?: QuotaReading[]; error?: string } | null>(null);
  const [asked, setAsked] = useState(0);
  // Signing in again reads the new account's quota; leaving the screen stops the request.
  useEffect(() => {
    const request = new AbortController();
    setReading(null);
    const show = (next: { readings?: QuotaReading[]; error?: string }) => {
      if (!request.signal.aborted) setReading(next);
    };
    ai.antigravityQuota(credential.id, request.signal).then(
      (readings) => show({ readings }),
      (error: unknown) => show({ error: errorMessage(error) }),
    );
    return () => request.abort();
  }, [credential.id, credential.refreshToken, asked]);

  const readings = reading?.readings;
  return (
    <Fragment>
      <View row items="center" gap={8}>
        <Note text={reading ? '남은 사용량' : '남은 사용량 불러오는 중…'} />
        <Button label="새로고침" variant="outline" size="small" disabled={!reading} onPress={() => setAsked((n) => n + 1)} />
      </View>
      {readings?.map((one) => <QuotaBar key={`${one.pool} ${one.window}`} reading={one} />)}
      {readings && !readings.length ? <Note text="Antigravity가 알려준 사용량 없음." /> : null}
      {reading?.error ? <Note text={reading.error} tone="error" /> : null}
    </Fragment>
  );
}

/**
 * An Antigravity credential's sign-in: who it is signed in as, and the buttons that sign it in. Google
 * sends the browser to a localhost address that nothing on the phone serves, so the user copies that
 * address from the browser's error page into the box here, as antigravity-auth's paste sign-in asks.
 */
function AntigravityLogin(props: { ai: AiStore; credential: Credential; children?: Node }) {
  const { ai, credential } = props;
  const { Button } = crack();
  const { Linking } = native();
  const [authorization, setAuthorization] = useState<Authorization | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState<(() => void) | null>(null);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  // Leaving the screen stops the sign-in.
  useEffect(() => () => busy?.(), [busy]);

  async function start() {
    setResult(null);
    try {
      const next = await ai.antigravityAuthorize();
      setAuthorization(next);
      setPasted('');
      void Linking.openURL(next.url);
    } catch (error) {
      setResult({ text: `로그인 시작 실패: ${error instanceof Error ? error.message : String(error)}`, ok: false });
    }
  }

  async function finish(started: Authorization) {
    const login = new AbortController();
    const { signal } = login;
    setBusy(() => () => login.abort());
    setResult(null);
    try {
      await ai.antigravityLogin(credential.id, started, pasted, signal);
      setResult({ text: '로그인 완료.', ok: true });
      setAuthorization(null);
    } catch (error) {
      // A cancelled sign-in was reset by cancel().
      if (signal.aborted) return;
      setResult({ text: `로그인 실패: ${error instanceof Error ? error.message : String(error)}`, ok: false });
    }
    setBusy(null);
  }

  function cancel() {
    busy?.();
    setBusy(null);
    setAuthorization(null);
  }

  return (
    <Fragment>
      <Note
        text={
          credential.refreshToken
            ? `로그인됨: ${credential.email || 'Google 계정'}`
            : 'Google 계정으로 로그인하면 Antigravity 사용량으로 Gemini 4와 Claude 5.5 모델을 호출함. API 키는 필요 없음.'
        }
      />
      {credential.refreshToken && !authorization ? <AntigravityQuota ai={ai} credential={credential} /> : null}
      <Note text="주의: Google의 Antigravity 약관은 다른 앱에서 Antigravity 로그인을 쓰는 것을 금지함. 이 계정의 Antigravity 사용이 정지될 수 있으니 잃어도 되는 계정으로만 로그인할 것." tone="error" />
      {authorization ? (
        <Fragment>
          <Note text={'1. 열린 Google 페이지에서 로그인하고 허용할 것.\n2. 브라우저가 연결할 수 없는 localhost 페이지로 이동하면, 주소창의 주소 전체를 복사할 것.\n3. 아래에 붙여넣고 "로그인 완료"를 누를 것.'} />
          <TextRow label="이동한 주소" placeholder="http://localhost:51121/oauth-callback?state=...&code=..." value={pasted} onChange={setPasted} disabled={!!busy} />
        </Fragment>
      ) : null}
      {result ? <Note text={result.text} tone={result.ok ? 'ok' : 'error'} /> : null}
      <ButtonRow>
        {authorization && !busy ? <Button label="로그인 완료" size="small" onPress={() => void finish(authorization)} /> : null}
        {authorization && !busy ? <Button label="로그인 페이지 열기" variant="outline" size="small" onPress={() => void Linking.openURL(authorization.url)} /> : null}
        {authorization ? (
          <Button label="취소" variant="outline" size="small" onPress={cancel} />
        ) : (
          <Button label={credential.refreshToken ? '다시 로그인' : 'Google 로그인'} size="small" onPress={() => void start()} />
        )}
        {props.children}
      </ButtonRow>
    </Fragment>
  );
}

/**
 * An OpenRouter credential's sign-in, beside its key box: the button that opens OpenRouter's page,
 * which creates a key for this app and shows a code, and the box the user pastes that code into.
 * The key it gives fills the key box.
 */
function OpenRouterLogin(props: { ai: AiStore; credential: Credential; children?: Node }) {
  const { ai, credential } = props;
  const { Button } = crack();
  const { Linking } = native();
  const [authorization, setAuthorization] = useState<OpenRouterAuthorization | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState<(() => void) | null>(null);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => () => busy?.(), [busy]);

  async function start() {
    setResult(null);
    try {
      const next = await ai.openRouterAuthorize();
      setAuthorization(next);
      setPasted('');
      void Linking.openURL(next.url);
    } catch (error) {
      setResult({ text: `로그인 시작 실패: ${errorMessage(error)}`, ok: false });
    }
  }

  async function finish(started: OpenRouterAuthorization) {
    const login = new AbortController();
    const { signal } = login;
    setBusy(() => () => login.abort());
    setResult(null);
    try {
      await ai.openRouterLogin(credential.id, started, pasted, signal);
      setResult({ text: '로그인 완료. 발급된 API 키를 저장함.', ok: true });
      setAuthorization(null);
    } catch (error) {
      if (signal.aborted) return;
      setResult({ text: `로그인 실패: ${errorMessage(error)}`, ok: false });
    }
    setBusy(null);
  }

  function cancel() {
    busy?.();
    setBusy(null);
    setAuthorization(null);
  }

  return (
    <Fragment>
      {credential.key ? null : <Note text="OpenRouter에 로그인하면 이 앱 전용 API 키를 발급받아 저장함. 사용 요금은 그 계정의 크레딧에서 나감." />}
      {authorization ? (
        <Fragment>
          <Note text={'1. 열린 OpenRouter 페이지에서 로그인하고 허용할 것.\n2. 페이지에 표시된 인증 코드를 복사할 것 (10분 안에).\n3. 아래에 붙여넣고 "로그인 완료"를 누를 것.'} />
          <TextRow label="인증 코드" value={pasted} onChange={setPasted} disabled={!!busy} />
        </Fragment>
      ) : null}
      {result ? <Note text={result.text} tone={result.ok ? 'ok' : 'error'} /> : null}
      <ButtonRow>
        {authorization && !busy ? <Button label="로그인 완료" size="small" onPress={() => void finish(authorization)} /> : null}
        {authorization && !busy ? <Button label="로그인 페이지 열기" variant="outline" size="small" onPress={() => void Linking.openURL(authorization.url)} /> : null}
        {authorization ? <Button label="취소" variant="outline" size="small" onPress={cancel} /> : <Button label="OpenRouter 로그인" size="small" onPress={() => void start()} />}
        {props.children}
      </ButtonRow>
    </Fragment>
  );
}

/** One credential: its provider, its rows with the name first, what it still lacks, and the button that removes it, beside the sign-in buttons when it has them. */
function CredentialSection(props: { ai: AiStore; credential: Credential; confirm: (message: string) => Promise<boolean> }) {
  const { ai, credential } = props;
  const { Button } = crack();
  const missing = missingCredential(credential, credential.provider);

  async function remove() {
    if (await props.confirm(`[${credentialLabel(credential)}] 연결을 삭제할까요? 이 연결을 쓰던 기능은 같은 종류의 다른 연결을 사용함.`)) ai.remove(credential.id);
  }

  const removeButton = <Button label="연결 삭제" variant="outline" size="small" onPress={() => void remove()} />;

  return (
    <Section title={providerLabel(credential.provider)}>
      {credentialFields(credential.provider).map((field) => (
        <FieldRow key={field.key} ai={ai} credential={credential} field={field} />
      ))}
      {missing ? <Note text={missing} tone="error" /> : null}
      {credential.provider === 'codex' ? (
        <CodexLogin ai={ai} credential={credential}>{removeButton}</CodexLogin>
      ) : credential.provider === 'antigravity' ? (
        <AntigravityLogin ai={ai} credential={credential}>{removeButton}</AntigravityLogin>
      ) : credential.provider === 'openrouter' ? (
        <OpenRouterLogin ai={ai} credential={credential}>{removeButton}</OpenRouterLogin>
      ) : (
        <ButtonRow>{removeButton}</ButtonRow>
      )}
    </Section>
  );
}

const MODELS_TITLE = '사용자 정의 모델';

const MODEL_PLACEHOLDERS: Record<Provider, string> = {
  gemini: '예: gemini-4-neon',
  firebase: '예: gemini-4-neon',
  deepseek: '예: deepseek-v4-flash',
  anthropic: '예: claude-sonnet-5-5',
  openrouter: '예: x-ai/grok-4.7',
  openai: '예: gpt-6.2-sol 또는 로컬 모델명',
  codex: '예: gpt-6.3-astra',
  antigravity: '예: antigravity-gemini-4-neon',
};

function customModelProblem(entry: CustomModel, earlier: readonly CustomModel[]): string {
  if (!entry.model) return '모델 ID 필요.';
  if (providerModelIds(entry.provider, earlier).includes(entry.model)) return '이미 목록에 있는 모델 ID임.';
  return '';
}

function CustomModelSection(props: {
  ai: AiStore;
  entry: CustomModel;
  earlier: readonly CustomModel[];
  confirm: (message: string) => Promise<boolean>;
}) {
  const { ai, entry, earlier } = props;
  const { Button } = crack();
  const problem = customModelProblem(entry, earlier);

  async function remove() {
    const title = customModelLabel(entry) || providerLabel(entry.provider);
    if (await props.confirm(`[${title}] 모델을 삭제할까요?`)) ai.removeModel(entry.id);
  }

  return (
    <Section title={providerLabel(entry.provider)}>
      <TextRow
        label="모델 ID"
        placeholder={MODEL_PLACEHOLDERS[entry.provider]}
        value={entry.model}
        onChange={(model) => ai.changeModel({ ...entry, model })}
      />
      <TextRow
        label="표시 이름 (선택)"
        desc="모델 선택 목록에 보일 이름. 비워두면 모델 ID를 그대로 표시함."
        placeholder="예: Grok 4.7"
        value={entry.label}
        onChange={(label) => ai.changeModel({ ...entry, label })}
      />
      {problem ? <Note text={problem} tone="error" /> : null}
      <ButtonRow>
        <Button label="모델 삭제" variant="outline" size="small" onPress={() => void remove()} />
      </ButtonRow>
    </Section>
  );
}

function CustomModelsScreen(props: { ai: AiStore; navigation: Navigation }) {
  const { ai } = props;
  const { Button, showDialog } = crack();
  const [, setTick] = useState(0);
  useEffect(() => ai.onChange(() => setTick((tick) => tick + 1)), []);
  const models = ai.customModels();

  const confirm = async (message: string) => (await showDialog({ title: MODELS_TITLE, description: message, primaryLabel: '삭제', secondaryLabel: '취소' })) === 'primary';

  return (
    <ScreenPage title={MODELS_TITLE} navigation={props.navigation}>
      <Section>
        <Note text="여기에 등록한 모델은 AI를 쓰는 모든 기능의 모델 선택 목록에 표시됨." />
        {models.length ? null : <Note text="등록된 사용자 정의 모델 없음. 아래에서 추가할 것." />}
      </Section>
      {models.map((entry, index) => (
        <CustomModelSection key={entry.id} ai={ai} entry={entry} earlier={models.slice(0, index)} confirm={confirm} />
      ))}
      <Section title="모델 추가">
        <ButtonRow>
          {PROVIDER_OPTIONS.map(([label, provider]) => (
            <Button key={provider} label={label} variant="outline" size="small" onPress={() => void ai.addModel(provider)} />
          ))}
        </ButtonRow>
      </Section>
    </ScreenPage>
  );
}

function CredentialsScreen(props: { ai: AiStore; navigation: Navigation; openModels: () => void }) {
  const { ai } = props;
  const { Button, showDialog } = crack();
  const [, setTick] = useState(0);
  // The rows show the credentials as stored, which may only now have loaded.
  useEffect(() => ai.onChange(() => setTick((tick) => tick + 1)), []);
  const credentials = ai.credentials();
  const customModels = ai.customModels().filter((entry) => entry.model);

  const confirm = async (message: string) => (await showDialog({ title: SETTINGS_TITLE, description: message, primaryLabel: '삭제', secondaryLabel: '취소' })) === 'primary';

  return (
    <ScreenPage title={SETTINGS_TITLE} navigation={props.navigation}>
      <Section>
        <Note text="AI를 쓰는 모든 기능이 여기 등록한 연결을 사용함. 같은 종류의 연결을 여러 개 등록할 수 있고, 어떤 연결과 모델을 쓸지는 각 기능의 설정에서 고름." />
        {credentials.length ? null : <Note text="등록된 연결 없음. 아래에서 추가할 것." />}
      </Section>
      {credentials.map((credential) => (
        <CredentialSection key={credential.id} ai={ai} credential={credential} confirm={confirm} />
      ))}
      <Section title="연결 추가">
        <ButtonRow>
          {PROVIDER_OPTIONS.map(([label, provider]) => (
            <Button key={provider} label={label} variant="outline" size="small" onPress={() => void ai.add(provider)} />
          ))}
        </ButtonRow>
      </Section>
      <Section title="모델">
        <LinkRow
          label={MODELS_TITLE}
          desc={customModels.length ? `등록된 모델 ${customModels.length}개 · 모델 선택 목록에 표시됨.` : '목록에 없는 모델을 등록해 각 기능의 모델 선택 목록에 표시함.'}
          onPress={props.openModels}
        />
      </Section>
    </ScreenPage>
  );
}

/** Adds the settings screens, and the row that opens them to Crack's settings list. Returns the undo. */
export function installSettingsUi(ai: AiStore): () => void {
  const modelsScreen = defineScreen('ai/models', (props) => <CustomModelsScreen ai={ai} navigation={props.navigation} />);
  const screen = defineScreen('ai/credentials', (props) => <CredentialsScreen ai={ai} navigation={props.navigation} openModels={() => modelsScreen.open()} />);
  const unregisterModels = modelsScreen.register();
  const unregister = screen.register();
  const unwrap = registerSettingRow(SETTINGS_TITLE, () => screen.open());
  return () => {
    unwrap();
    unregister();
    unregisterModels();
  };
}
