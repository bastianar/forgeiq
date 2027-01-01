import { useSearchParams } from 'react-router';

/** Keeps filters and the page number in the URL so views can be shared. */
export function useFilters() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);

  function setFilter(name: string, value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(name, value);
        else next.delete(name);
        if (name !== 'page') next.delete('page');
        return next;
      },
      { replace: true },
    );
  }

  return {
    page,
    get: (name: string) => params.get(name) ?? '',
    setFilter,
    /** Sets the filters in one navigation; two calls in a row would overwrite each other. */
    replace: (next: Record<string, string>) => setParams(next, { replace: true }),
    reset: () => setParams({}, { replace: true }),
    active: [...params.keys()].some((key) => key !== 'page'),
  };
}
