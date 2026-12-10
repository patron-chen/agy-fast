declare module "sidecar_sdk"
{
  export interface SidecarResponseOptions
  {
    status?: number;
    contentType?: string;
    headers?: Record<string, string>;
  }

  export class Response
  {
    constructor(body: string | Buffer, options?: SidecarResponseOptions);
  }

  export type SidecarApiHandler = (
    data: Record<string, unknown>,
  ) => unknown | Promise<unknown>;

  export class SidecarApp
  {
    config: Record<string, string | undefined>;
    page(route: string, handler: () => string | Response | Promise<string | Response>): void;
    api(route: string, handler: SidecarApiHandler, method?: "GET" | "POST" | "PUT" | "DELETE"): void;
    run(): void;
  }
}
