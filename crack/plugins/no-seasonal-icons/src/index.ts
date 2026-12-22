// Keeps Crack's usual launcher icon instead of its seasonal ones.
//
// In Crack 2.2.12, module 5173 exports APP_ICON_NAMES, the seasonal icons ['Christmas', 'Halloween'].
// useAppIconSync (module 5172) reads the server flag contents-app-alternate-icon and switches the
// launcher to the activity alias of the name it picks from that list, or back to MainActivityDefault
// when it picks none. Emptying the list makes it pick none, so a phone that already shows a seasonal
// icon gets the usual one back the next time it syncs.
import { defines } from '../../lib/modules.ts';

const isIconNames = (value: unknown) =>
  Array.isArray(value) && value.length > 0 && value.every((name) => typeof name === 'string');

palace.plugin({
  id: 'no-seasonal-icons',
  name: 'No seasonal app icons',

  preInit({ onCleanup, logger }) {
    onCleanup(
      palace.modules.getModules(
        defines<{ APP_ICON_NAMES: Array<string> }>({ APP_ICON_NAMES: isIconNames }),
        ({ APP_ICON_NAMES: names }, id) => {
          const removed = names.splice(0);
          onCleanup(() => void names.push(...removed));
          logger.log(`Removed the app icons ${removed.join(', ')} in module ${id}`);
        },
        { max: 1 },
      ),
    );
  },
});
