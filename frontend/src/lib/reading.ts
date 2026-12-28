import { api } from "./api";
import { makeQueue } from "./queue";
import { putItem } from "./store";

const reading = makeQueue(async (id) => {
  const item = await api.readPrint(id);
  putItem(item);
  return Boolean(item.printText || item.printAbout);
});

/** How far reading the clothes is. It carries on while other screens are open. */
export const useReading = reading.use;
export const stopReading = reading.stop;
/** Has AI look for words and graphics on these items, one at a time. */
export const readPrints = reading.run;
