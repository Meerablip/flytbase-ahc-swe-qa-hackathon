const STORAGE = 'operatorKey';

export const operatorKey = {
  get: (): string => localStorage.getItem(STORAGE) ?? '',
  set: (k: string) => localStorage.setItem(STORAGE, k),
  clear: () => localStorage.removeItem(STORAGE),
};
