// 기억에 대해 묻기, as a screen that leads to the memories an answer names.
import { h } from '../../../../lib/react.ts';
import { defineScreen } from '../../../../lib/screen.tsx';
import { Ask } from '../ask.tsx';
import { ASK_TITLE } from '../words.ts';
import { sharedScreen } from './shared.tsx';
import { memoryScreen } from './memory.tsx';
import type { RoomParams } from './page.tsx';

export const askScreen = defineScreen<RoomParams>('hyperthymesia/ask', ({ navigation, route }) => (
  <Ask
    {...route.params}
    title={ASK_TITLE}
    navigation={navigation}
    onOpen={(nodeId) => memoryScreen.open({ ...route.params, focus: nodeId })}
    onSettings={() => sharedScreen.open(route.params)}
  />
));
