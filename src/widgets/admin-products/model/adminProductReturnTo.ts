export const adminProductReturnTo = (candidate: string | null) => candidate && /^\/admin\/(products|agents)(\/\d+)?(\?[^\\]*)?$/.test(candidate) ? candidate : undefined;

export const adminProductCardReturnTo = (candidate: string | null, id: number) =>
  candidate === `/catalog/${id}/detail` || candidate === `/giveaways/${id}` ? candidate : undefined;
