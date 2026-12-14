import { createClient, type Client } from 'graphql-ws';

/**
 * The GraphQL connection (transport/websocket.md): graphql-transport-ws on the advertised
 * graphqlWebsocketUrl, with the session headers in connection_init's payload.
 */
export interface GqlResult<T> {
  data?: T;
  errors?: ReadonlyArray<{ message: string }>;
}

export interface GqlConnection {
  subscribe<T>(query: string, operationName: string, onData: (data: T) => void, variables?: Record<string, unknown>): () => void;
  request<T>(query: string, operationName: string, variables?: Record<string, unknown>): Promise<GqlResult<T>>;
  close(): void;
}

export interface ConnectOptions {
  url: string;
  sessionToken: string;
  clientSessionUUID: string;
  clientType: string;
  onClosed?: (code: number, reason: string) => void;
  onConnected?: () => void;
}

/** Close codes the server uses for a refusal that retrying cannot fix (websocket.md §2.3). */
const FATAL_CLOSE = new Set([4403]);

export function connectGql(opts: ConnectOptions): GqlConnection {
  const client: Client = createClient({
    url: opts.url,
    lazy: false,
    connectionParams: () => ({
      headers: {
        'X-Session-Token': opts.sessionToken,
        'X-ClientSessionUUID': opts.clientSessionUUID,
        'X-ClientType': opts.clientType,
        'X-ClientIsMobile': 'false',
      },
    }),
    // transport/session.md §3.3: reconnect with the same token and UUID; never after 4403.
    retryAttempts: 10,
    shouldRetry: (e) => !(e instanceof CloseEvent && FATAL_CLOSE.has(e.code)),
    on: {
      connected: () => opts.onConnected?.(),
      closed: (e) => {
        const ev = e as CloseEvent;
        opts.onClosed?.(ev?.code ?? 0, ev?.reason ?? '');
      },
    },
  });

  return {
    subscribe(query, operationName, onData, variables = {}) {
      return client.subscribe(
        { query, operationName, variables },
        {
          next: (r) => {
            if (r.data) onData(r.data as never);
            if (r.errors?.length) console.warn(`[meet] ${operationName}:`, r.errors);
          },
          error: (e) => console.warn(`[meet] ${operationName} failed:`, e),
          complete: () => {},
        },
      );
    },
    request<T>(query: string, operationName: string, variables: Record<string, unknown> = {}) {
      return new Promise<GqlResult<T>>((resolve) => {
        let result: GqlResult<T> = {};
        client.subscribe(
          { query, operationName, variables },
          {
            next: (r) => {
              result = { data: r.data as T, errors: r.errors as GqlResult<T>['errors'] };
            },
            error: (e) => {
              const message = Array.isArray(e)
                ? e.map((x: { message?: string }) => x.message).join('; ')
                : e instanceof Error
                  ? e.message
                  : String((e as CloseEvent)?.reason ?? e);
              resolve({ errors: [{ message }] });
            },
            complete: () => resolve(result),
          },
        );
      });
    },
    close() {
      void client.dispose();
    },
  };
}
