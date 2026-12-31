import { createMcpHandler } from 'mcp-handler';

import { validateMcpKey } from '@/lib/api/auth';
import { jsonError } from '@/lib/api/responses';
import {
  type FileTicketResult,
  type ListTicketsResult,
  OPEN_TICKET_LIMIT,
  type OpenTicket,
  fileCodeTicket,
  fileTicketSchema,
  listOpenCodeTickets,
  listTicketsSchema,
} from '@/lib/data/agent-tickets';
import { MCP_INSTRUCTIONS } from '@/lib/mcp/instructions';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * The alfred connector: an MCP server any of the owner's Claude sessions can reach, whatever repo
 * or chat it is in. Two tools, both about code tickets. A tool added here reaches every one of
 * those sessions, including ones reading hostile text on public repos.
 */

interface ToolResult {
  // The SDK's result type carries an index signature.
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

function say(text: string): ToolResult {
  return { content: [{ type: 'text', text }] };
}

function refuse(text: string): ToolResult {
  return { ...say(text), isError: true };
}

/** Run a tool, answering a database failure without passing its text to the caller. */
async function answer(failure: string, tool: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await tool();
  } catch (error) {
    console.error('[mcp]', error);
    return refuse(failure);
  }
}

function describeFiling(result: FileTicketResult): ToolResult {
  switch (result.outcome) {
    case 'filed': {
      return say(
        `Filed in the Inbox of ${result.projectKey}. It has no ref until it is dispatched.`,
      );
    }
    case 'already_open': {
      const { ref, state } = result.ticket;
      const where = ref === null ? state : `${ref}, ${state}`;
      return say(
        `Not filed: ${result.projectKey} already has an open ticket with this title (${where}).`,
      );
    }
    case 'already_filed': {
      return say('Not filed: this session already filed a ticket with this title.');
    }
    case 'refused': {
      return refuse(`Not filed: ${result.reason}`);
    }
  }
}

/** One ticket per line. The owner's own titles may hold line breaks, so they are folded. */
function ticketLine({ title, ref, state }: OpenTicket): string {
  return `${state.padEnd(18)}${(ref ?? '—').padEnd(9)}${title.replaceAll(/\s+/g, ' ')}`;
}

function describeListing(result: ListTicketsResult): ToolResult {
  if (result.outcome === 'refused') return refuse(result.reason);
  if (result.tickets.length === 0) return say(`${result.projectKey} has no open code tickets.`);
  const lines = result.tickets.map((ticket) => ticketLine(ticket));
  if (result.isCut) {
    lines.push(
      `(Cut at ${String(OPEN_TICKET_LIMIT)}: ${result.projectKey} has older open tickets not shown.)`,
    );
  }
  return say(lines.join('\n'));
}

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'file_code_ticket',
      {
        title: 'File a code ticket',
        description:
          'File a code ticket into the Inbox of one of the owner’s projects, for the owner to read and dispatch. In a Claude Code cloud session pass the value of CLAUDE_CODE_REMOTE_SESSION_ID as session_id; otherwise leave it out.',
        inputSchema: fileTicketSchema,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      },
      (input) =>
        answer(
          'alfred could not file the ticket. Show the owner the title and notes instead.',
          async () => describeFiling(await fileCodeTicket(createAdminClient(), input)),
        ),
    );
    server.registerTool(
      'list_open_code_tickets',
      {
        title: 'List open code tickets',
        description:
          'List a project’s open code tickets, one per line: state, ref (— until dispatched) and title. Check it before filing.',
        inputSchema: listTicketsSchema,
        annotations: { readOnlyHint: true },
      },
      ({ project }) =>
        answer('alfred could not list the tickets.', async () =>
          describeListing(await listOpenCodeTickets(createAdminClient(), project)),
        ),
    );
  },
  { serverInfo: { name: 'alfred', version: '1.0.0' }, instructions: MCP_INSTRUCTIONS },
);

/**
 * The key is checked here, before the MCP handler runs. Its own auth wrapper would answer with
 * OAuth metadata, inviting the connector to look for a sign-in that doesn't exist.
 */
async function handle(request: Request): Promise<Response> {
  if (!validateMcpKey(request)) return jsonError(401, 'Unauthorized');
  return handler(request);
}

export { handle as DELETE, handle as GET, handle as POST };
