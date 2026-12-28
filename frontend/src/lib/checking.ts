import { api } from "./api";
import { openFlaws } from "./condition";
import { makeQueue } from "./queue";
import { putItem } from "./store";

/** Has the AI helper look for stains and damage on one item after another. */
export const checking = makeQueue(async (id) => {
  const item = await api.checkCondition(id);
  putItem(item);
  return openFlaws(item).length > 0;
});
