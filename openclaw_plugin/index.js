import { Agent } from "./src/agent.js";
import { Clients, RequestError } from "./src/clients.js";
import { createHandler, PREFIX } from "./src/http.js";

const MAX_CLIENTS = 16;

export default {
  id: "openclaw-assist",
  name: "OpenClaw Assist",
  description: "Lets a Home Assistant voice assistant talk to one OpenClaw agent",
  register(api) {
    const agent = new Agent(api, api.pluginConfig ?? {});
    const clients = new Clients(
      api.runtime.state.openKeyedStoreV2({
        namespace: "clients",
        maxEntries: MAX_CLIENTS,
        overflowPolicy: "reject-new",
      }),
    );

    api.registerHttpRoute({
      path: PREFIX,
      auth: "plugin",
      match: "prefix",
      handler: createHandler({ agent, clients, logger: api.logger }),
    });

    const admin = (name, run) =>
      api.registerGatewayMethod(
        `openclaw-assist.${name}`,
        async ({ params, respond }) => {
          try {
            respond(true, await run(params ?? {}));
          } catch (error) {
            const message = error instanceof RequestError ? error.code : "internal_error";
            respond(false, undefined, { code: "INVALID_REQUEST", message });
          }
        },
        { scope: "operator.admin" },
      );
    admin("pair", ({ label }) => clients.createCode(label));
    admin("list", async () => ({ clients: await clients.list() }));
    admin("revoke", async ({ id }) => ({ revoked: await clients.revoke(id) }));
  },
};
