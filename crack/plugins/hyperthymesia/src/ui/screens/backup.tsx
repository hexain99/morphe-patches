// Every chat's memories to a file and back, on the screen of stored chats.
import type { App } from '../../app.ts';
import { MEMORY_FORMAT } from '../../store/backup.ts';
import { isAgeArmor } from '../../../../lib/age.ts';
import { crack } from '../../../../lib/crack.ts';
import { askPassword, ButtonRow, Note, Section } from '../../../../lib/kit.tsx';
import { h, useState } from '../../../../lib/react.ts';
import { errorMessage, fileStamp } from '../../../../lib/util.ts';
import { whenOf } from '../words.ts';
import type { Outcome } from './page.tsx';

const EXPORT_LABEL = '파일로 내보내기';
const IMPORT_LABEL = '파일에서 가져오기';

/** Every room's memory to a file in the Download folder, and back from a file the player picks. */
export function Backup(props: { app: App; onImported: () => void }) {
  const { app } = props;
  const { userFiles } = app;
  const { Button } = crack();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Outcome | null>(null);
  if (!userFiles) {
    return null;
  }
  const run = (work: () => Promise<string | null>) => {
    setBusy(true);
    setResult(null);
    work()
      .then(
        (text) => setResult(text ? { text, ok: true } : null),
        (error: unknown) => setResult({ text: errorMessage(error), ok: false }),
      )
      .finally(() => setBusy(false));
  };
  /** Says that a password takes a while, before the work with it. */
  const decoding = (password: string) =>
    setResult(
      password ? { text: '암호를 처리하는 중... (1분 정도 걸릴 수 있습니다)', ok: true } : null,
    );
  const exportFile = () =>
    run(async () => {
      const password = await askPassword(
        EXPORT_LABEL,
        '비밀번호를 넣으면 파일을 암호화합니다. 잊으면 열 수 없습니다.',
        '내보내기',
        '비밀번호 (선택)',
      );
      if (password === null) {
        return null;
      }
      decoding(password);
      const { text, file } = await app.exportMemories(password);
      const where = await userFiles.saveText(
        `${MEMORY_FORMAT}-${fileStamp(new Date())}${password ? '.age' : ''}.txt`,
        text,
        'text/plain',
      );
      return `${password ? '암호화해 ' : ''}채팅 ${file.tables.room.length}개, 규칙 모음 ${file.tables.collection.length}개를 저장했습니다: ${where}`;
    });
  const importFile = () =>
    run(async () => {
      const picked = await userFiles.openText();
      if (!picked) {
        return null;
      }
      const password = isAgeArmor(picked.text)
        ? await askPassword(
            IMPORT_LABEL,
            '암호화된 파일입니다. 내보낼 때 넣은 비밀번호를 넣어 주세요.',
            '열기',
            '비밀번호',
          )
        : '';
      if (password === null) {
        return null;
      }
      decoding(password);
      const file = await app.readMemories(picked.text, password);
      const rooms = file.tables.room.length;
      const collections = file.tables.collection.length;
      const pressed = await crack().showDialog({
        title: IMPORT_LABEL,
        description: `${picked.name}${file.exportedAt ? ` (${whenOf(file.exportedAt)})` : ''}의 채팅 ${rooms}개와 규칙 모음 ${collections}개를 이 기기에 가져옵니다. 이 기기에 같은 채팅이나 규칙 모음이 있으면 파일의 내용으로 바뀝니다.`,
        primaryLabel: '가져오기',
        secondaryLabel: '취소',
      });
      if (pressed !== 'primary') {
        return null;
      }
      await app.importMemories(file);
      props.onImported();
      return `채팅 ${rooms}개와 규칙 모음 ${collections}개를 가져왔습니다.`;
    });
  return (
    <Section>
      <Note text="모든 채팅의 기억과 규칙 모음을 한 파일로 옮깁니다. 채팅마다 켠 설정과 AI 연결은 들어가지 않습니다." />
      <ButtonRow>
        <Button
          variant="outline"
          size="default"
          label={EXPORT_LABEL}
          disabled={busy}
          onPress={exportFile}
        />
        <Button
          variant="outline"
          size="default"
          label={IMPORT_LABEL}
          disabled={busy}
          onPress={importFile}
        />
      </ButtonRow>
      {result ? <Note text={result.text} tone={result.ok ? 'ok' : 'error'} /> : null}
    </Section>
  );
}
