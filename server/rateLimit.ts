/* Limite de paralelismo (concorrência), complementar ao limite por
   minuto: quantas requisições podem estar EM ANDAMENTO ao mesmo
   tempo por chave (IP, sessão) e no total da instância.

   Por que existe: o limite por minuto (240/min por IP em
   api/index.ts) não impede, por exemplo, 200 requisições simultâneas
   pesadas (dashboard, exportação, backup) saturando a instância e o
   banco de uma vez. Aqui o excesso recebe 429 na hora, sem enfileirar
   (fila só trocaria saturação por latência e timeout).

   Memória da instância: serverless pode ter várias instâncias, então
   é uma barreira por instância — somada ao limite por minuto e aos
   limites persistentes de login/2FA/registro no banco. Não é um
   limite global exato entre instâncias. */

export type ConcurrencyKey = { key: string; limit: number };

export type ConcurrencyLimiter = {
  /** Tenta ocupar uma vaga em todas as chaves + no total. Devolve a
      função de liberação (idempotente) ou null se algum limite já
      estiver cheio — nesse caso nenhuma vaga é ocupada. */
  acquire: (keys: ConcurrencyKey[]) => (() => void) | null;
  /** Requisições em andamento nesta instância (diagnóstico/teste). */
  inFlight: () => number;
};

export function createConcurrencyLimiter(
  globalLimit: number,
): ConcurrencyLimiter {
  const counts = new Map<string, number>();
  let total = 0;
  return {
    acquire(keys) {
      if (total >= globalLimit) return null;
      for (const { key, limit } of keys) {
        if ((counts.get(key) ?? 0) >= limit) return null;
      }
      total += 1;
      for (const { key } of keys) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        total -= 1;
        for (const { key } of keys) {
          const next = (counts.get(key) ?? 1) - 1;
          // Apaga a chave zerada: o mapa não acumula IPs/sessões
          // antigos para sempre numa instância de vida longa.
          if (next <= 0) counts.delete(key);
          else counts.set(key, next);
        }
      };
    },
    inFlight: () => total,
  };
}
