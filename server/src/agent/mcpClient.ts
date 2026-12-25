// Genie talks to Twiggy only through the MCP server, exactly like Claude Desktop or Cursor would.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Db } from "../db/index.js";
import { buildMcpServer } from "../mcp/server.js";

export interface McpSession {
  client: Client;
  close(): Promise<void>;
}
export type McpConnector = (auth: { token: string; userId: string }) => Promise<McpSession>;

/** Over Streamable HTTP to /mcp with the user's bearer token (the production path). */
export const httpConnector =
  (mcpUrl: string): McpConnector =>
  async ({ token }) => {
    const client = new Client({ name: "genie", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
    await client.connect(transport);
    return { client, close: () => client.close() };
  };

/** Same server, linked in memory (used by tests; skips the network but not the auth binding). */
export const inProcessConnector =
  (db: Db): McpConnector =>
  async ({ userId }) => {
    const server = buildMcpServer({ db, userId });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "genie", version: "1.0.0" });
    await client.connect(b);
    return { client, close: async () => { await client.close(); await server.close(); } };
  };
