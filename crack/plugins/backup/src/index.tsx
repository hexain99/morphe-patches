// A row "플러그인 데이터 백업" in Crack's settings, which opens a screen that saves the data of every plugin
// to one file in the Download folder and takes it back from such a file, on this device or another.
// What goes in is each plugin's to say, with api.backup (backup.ts).
//
// API keys and sign-ins go only into a file with a password, since anyone who gets the file could
// use them.
import { isAgeArmor } from '../../lib/age.ts';
import { nativeBinary } from '../../lib/binary.ts';
import { crack } from '../../lib/crack.ts';
import { askPassword, ButtonRow, Note, Section } from '../../lib/kit.tsx';
import { h, useState } from '../../lib/react.ts';
import { defineScreen, ScreenPage } from '../../lib/screen.tsx';
import type { ScreenProps } from '../../lib/screen.tsx';
import { registerSettingRow } from '../../lib/setting-list.ts';
import { nativeUserFiles } from '../../lib/user-files.ts';
import { errorMessage, fileStamp } from '../../lib/util.ts';
import { collect, FORMAT, readFile, restore, writeFile } from './backup.ts';
import type { Failure } from './backup.ts';

const TITLE = '플러그인 데이터 백업';
const EXPORT = '모두 내보내기';
const IMPORT = '모두 가져오기';

interface Line {
  text: string;
  tone?: 'ok' | 'error';
}

const failures = (failed: ReadonlyArray<Failure>, what: string): Array<Line> =>
  failed.map(({ name, reason }) => ({ text: `${name}: ${what} (${reason})`, tone: 'error' }));

/** Says that a password takes a while, before the work with it. */
const working = (text: string, password: string): Array<Line> => [
  { text: password ? `${text} (암호 처리에 1분 정도 걸릴 수 있습니다)` : text },
];

function BackupScreen(props: ScreenProps<undefined>) {
  const { Button, showDialog } = crack();
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<Array<Line>>([]);

  /** Runs the work and shows what it resolves to, or nothing when the player backed out. */
  async function run(work: () => Promise<Array<Line>>) {
    setBusy(true);
    setLines([]);
    try {
      setLines(await work());
    } catch (error) {
      setLines([{ text: errorMessage(error), tone: 'error' }]);
    }
    setBusy(false);
  }

  async function exportAll(): Promise<Array<Line>> {
    const password = await askPassword(
      EXPORT,
      '비밀번호를 넣으면 파일을 암호화하고 AI 연결의 API 키와 로그인도 담습니다. 비우면 API 키와 로그인은 빠집니다. 비밀번호를 잊으면 파일을 열 수 없습니다.',
      '내보내기',
      '비밀번호 (선택)',
    );
    if (password === null) {
      return [];
    }
    setLines(working('내보내는 중...', password));
    const { file, failed } = await collect(palace.plugins.backups(), !!password);
    const names = Object.values(file.plugins).map(({ name }) => name);
    if (!names.length) {
      return [{ text: '내보낼 데이터가 없습니다.' }, ...failures(failed, '내보내지 못했습니다')];
    }
    const where = await nativeUserFiles().saveText(
      `${FORMAT}-${fileStamp(new Date(file.exportedAt))}${password ? '.age' : ''}.txt`,
      await writeFile(nativeBinary(), file, password),
      'text/plain',
    );
    return [
      {
        text: `플러그인 ${names.length}개의 데이터를 ${password ? '암호화해 ' : ''}저장했습니다: ${where}`,
        tone: 'ok',
      },
      ...(password
        ? []
        : [{ text: '비밀번호가 없어 AI 연결의 API 키와 로그인은 넣지 않았습니다.' }]),
      ...failures(failed, '내보내지 못했습니다'),
    ];
  }

  async function importAll(): Promise<Array<Line>> {
    const picked = await nativeUserFiles().openText();
    if (!picked) {
      return [];
    }
    const password = isAgeArmor(picked.text)
      ? await askPassword(
          IMPORT,
          '암호화된 파일입니다. 내보낼 때 넣은 비밀번호를 넣어 주세요.',
          '열기',
          '비밀번호',
        )
      : '';
    if (password === null) {
      return [];
    }
    setLines(working('파일을 여는 중...', password));
    const file = await readFile(nativeBinary(), picked.text, password);
    const names = Object.values(file.plugins).map(({ name }) => name);
    const pressed = await showDialog({
      title: IMPORT,
      description: `${new Date(file.exportedAt).toLocaleString()}에 내보낸 플러그인 ${names.length}개의 데이터를 가져옵니다: ${names.join(', ')}\n\n설정은 파일의 것으로 바뀝니다. 기억, 로어팩, AI 연결은 같은 것만 파일의 것으로 바뀌고 나머지는 남습니다. 되돌릴 수 없으니 필요하면 지금 데이터를 먼저 내보내 주세요.`,
      primaryLabel: '가져오기',
      secondaryLabel: '취소',
    });
    if (pressed !== 'primary') {
      return [];
    }
    setLines([{ text: '가져오는 중...' }]);
    const restored = await restore(palace.plugins.backups(), file);
    return [
      {
        text: `플러그인 ${restored.names.length}개의 데이터를 가져왔습니다.`,
        tone: restored.names.length ? 'ok' : undefined,
      },
      ...(restored.restart
        ? [{ text: '일부 설정은 앱을 다시 시작하면 적용됩니다. 지금 다시 시작해 주세요.' }]
        : []),
      ...(restored.missing.length
        ? [{ text: `이 앱에 없거나 꺼져 있어 건너뛴 플러그인: ${restored.missing.join(', ')}` }]
        : []),
      ...failures(restored.failed, '가져오지 못했습니다'),
    ];
  }

  return (
    <ScreenPage title={TITLE} navigation={props.navigation}>
      <Section>
        <Note text="모든 플러그인의 설정과 데이터를 다운로드 폴더에 한 파일로 저장하고, 그 파일에서 다시 가져옵니다. 앱을 새로 설치하거나 기기를 바꿀 때 쓸 수 있습니다." />
        <Note text="주소로 설치한 플러그인 자체와, 다시 만들거나 받아 올 수 있는 데이터(검색 준비, 이용 내역, 로그 등)는 들어가지 않습니다." />
        <ButtonRow>
          <Button
            label={EXPORT}
            variant="outline"
            size="default"
            disabled={busy}
            onPress={() => void run(exportAll)}
          />
          <Button
            label={IMPORT}
            variant="outline"
            size="default"
            disabled={busy}
            onPress={() => void run(importAll)}
          />
        </ButtonRow>
        {lines.map(({ text, tone }) => (
          <Note key={text} text={text} tone={tone} />
        ))}
      </Section>
    </ScreenPage>
  );
}

const screen = defineScreen('backup/backup', BackupScreen);

palace.plugin({
  id: 'backup',
  name: 'Plugin data backup',

  init({ onCleanup }) {
    onCleanup(screen.register());
    onCleanup(registerSettingRow(TITLE, () => screen.open()));
  },
});
