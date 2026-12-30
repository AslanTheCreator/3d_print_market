import { parseOrderDateTimestamp } from "./orderDate";

export const sortOrderHistories = <T extends { changedAt: string }>(
  histories: readonly T[],
  newestFirst = false,
): T[] =>
  histories
    .map((history, index) => ({
      history,
      index,
      timestamp: parseOrderDateTimestamp(history.changedAt),
    }))
    .sort((first, second) => {
      const firstIsValid = first.timestamp !== null;
      const secondIsValid = second.timestamp !== null;

      if (firstIsValid !== secondIsValid) return firstIsValid ? -1 : 1;
      if (!firstIsValid) return first.index - second.index;

      return (
        (newestFirst ? -1 : 1) * ((first.timestamp as number) - (second.timestamp as number)) ||
        first.index - second.index
      );
    })
    .map(({ history }) => history);
