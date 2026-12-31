// Stands in for OpenClaw's keyed store.
export function memoryStore() {
  const rows = new Map();
  return {
    rows,
    register: async (key, value) => void rows.set(key, value),
    lookup: async (key) => rows.get(key),
    entries: async () => [...rows].map(([key, value]) => ({ key, value })),
    delete: async (key) => rows.delete(key),
  };
}
