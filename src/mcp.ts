#!/usr/bin/env node
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import {
  loadSoundingsPreferences,
  resolveRuntimeSeatAuthor,
} from "./config.ts";
import { SoundingBookStore, computeCounts, resolveOriginator } from "./store.ts";
import type {
  SoundingOption,
  SoundingRecord,
  SoundingVisibility,
} from "./types.ts";

const MCP_SERVER_VERSION = "0.2.1";

export interface McpServerOptions {
  cwd?: string;
  agentDir?: string;
  env?: Record<string, string | undefined>;
  now?: () => number;
  pollIntervalMs?: number;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: "take_sounding",
    description:
      "Ask the human a multi-choice decision question in the shared workspace Sounding Book. When reversible is true and reversible_default_id is declared, adopts nisi provisionally unless wait=true; when reversible is false, queues as pending in /soundings (or polls if wait=true).",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: "The decision question to ask the human" },
        context: { type: "string", description: "Optional background context" },
        options: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
              preview: { type: "string" },
              anchor: { type: "string", enum: ["top", "bottom"] },
            },
            required: ["id", "label"],
          },
        },
        recommended_id: { type: "string" },
        recommended_ids: { type: "array", items: { type: "string" } },
        rationale: { type: "string" },
        confidence: { type: "string" },
        if_wrong: { type: "string" },
        reversible: {
          type: "boolean",
          description: "True only if adopting reversible_default_id(s) on away/timeout is safely reversible.",
        },
        reversible_default_id: { type: "string" },
        reversible_default_ids: { type: "array", items: { type: "string" } },
        reversal_plan: { type: "string" },
        timeout_ms: { type: "number" },
        allow_multiple: {
          type: "boolean",
          description: "If true, multi-select checkbox mode (default: false).",
        },
        min_selections: { type: "number" },
        max_selections: { type: "number" },
        randomize_options: { type: "boolean" },
        petname: { type: "string", description: "Optional series handle (normalized to SND-<HANDLE>)." },
        amends_id: { type: "string", description: "Prior sounding id (snd-...) or petname (SND-...) being amended." },
        completed_ids: { type: "array", items: { type: "string" } },
        wait: {
          type: "boolean",
          description: "If true, poll the Sounding Book until resolved by human or timeout_ms elapses (default false).",
        },
        authored_by: { type: "string", description: "Seat alias signing this sounding" },
        visibility: { type: "string", description: "'workspace' (default) or 'session'" },
        cwd: { type: "string", description: "Workspace path (defaults to server cwd)" },
      },
      required: ["question", "options", "reversible"],
    },
  },
  {
    name: "list_soundings",
    description: "List soundings from the shared workspace Sounding Book.",
    inputSchema: {
      type: "object",
      properties: {
        actionable_only: {
          type: "boolean",
          description: "If true, return only pending and nisi items (default false)",
        },
        status: {
          type: "string",
          description: "Optional filter: pending | nisi | absolute | overridden | cancelled | superseded | lapsed",
        },
        cwd: { type: "string", description: "Workspace path (defaults to server cwd)" },
      },
    },
  },
  {
    name: "get_sounding",
    description: "Fetch a single sounding record by sounding_id (snd-...) or petname (SND-...).",
    inputSchema: {
      type: "object",
      properties: {
        sounding_id: { type: "string", description: "The sounding id (snd-...) or petname (SND-...)" },
        cwd: { type: "string", description: "Workspace path (defaults to server cwd)" },
      },
      required: ["sounding_id"],
    },
  },
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatRecordForMcp(record: SoundingRecord): Record<string, unknown> {
  const origin = resolveOriginator(record);
  return {
    id: record.id,
    ...(record.petname !== undefined ? { petname: record.petname } : {}),
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    ...(record.supersedesId !== undefined ? { supersedesId: record.supersedesId } : {}),
    ...(record.supersededById !== undefined ? { supersededById: record.supersededById } : {}),
    ...(record.pendingAmendmentId !== undefined
      ? { pendingAmendmentId: record.pendingAmendmentId }
      : {}),
    question: record.question,
    ...(record.context !== undefined ? { context: record.context } : {}),
    status: record.status,
    resolvedBy: record.resolvedBy,
    originatorKind: origin.kind,
    originatorLabel: origin.label,
    authoredBy: record.authoredBy,
    visibility: record.visibility ?? "workspace",
    reversible: record.reversible,
    reversibleDefaultId: record.reversibleDefaultId,
    ...(record.reversibleDefaultIds !== undefined
      ? { reversibleDefaultIds: record.reversibleDefaultIds }
      : {}),
    reversalPlan: record.reversalPlan,
    ...(record.allowMultiple !== undefined ? { allowMultiple: record.allowMultiple } : {}),
    chosenOptionId: record.chosenOptionId,
    chosenOptionLabel: record.chosenOptionLabel,
    ...(record.chosenOptionIds !== undefined ? { chosenOptionIds: record.chosenOptionIds } : {}),
    ...(record.chosenOptionLabels !== undefined
      ? { chosenOptionLabels: record.chosenOptionLabels }
      : {}),
    ...(record.uncheckedOptionIds !== undefined
      ? { uncheckedOptionIds: record.uncheckedOptionIds }
      : {}),
    isCustomAnswer: record.isCustomAnswer,
    note: record.note,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    answeredAt: record.answeredAt,
  };
}

export class SoundingsMcpServer {
  private readonly defaultCwd: string;
  private readonly agentDir?: string;
  private readonly env: Record<string, string | undefined>;
  private readonly now: () => number;
  private readonly pollIntervalMs: number;

  constructor(options: McpServerOptions = {}) {
    this.defaultCwd = path.resolve(options.cwd ?? process.cwd());
    if (options.agentDir !== undefined) this.agentDir = options.agentDir;
    this.env = options.env ?? process.env;
    this.now = options.now ?? (() => Date.now());
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
  }

  private getStore(cwd?: string): SoundingBookStore {
    const resolved = path.resolve(cwd && cwd.trim().length > 0 ? cwd : this.defaultCwd);
    return new SoundingBookStore({
      cwd: resolved,
      ...(this.agentDir !== undefined ? { agentDir: this.agentDir } : {}),
      env: this.env,
      now: this.now,
    });
  }

  async handleMessage(raw: unknown): Promise<Record<string, unknown> | null> {
    if (!isRecord(raw)) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request" },
      };
    }

    const req = raw as JsonRpcRequest;
    const hasId = req.id !== undefined;
    const method = req.method;

    if (typeof method !== "string") {
      if (!hasId) return null;
      return {
        jsonrpc: "2.0",
        id: req.id ?? null,
        error: { code: -32600, message: "Invalid Request: missing method" },
      };
    }

    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      return null;
    }

    if (method === "initialize") {
      const clientVersion =
        isRecord(req.params) && typeof req.params.protocolVersion === "string"
          ? req.params.protocolVersion
          : "2024-11-05";
      return {
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: {
          protocolVersion: clientVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: "soundings-mcp",
            version: MCP_SERVER_VERSION,
          },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id: req.id ?? null, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: {
          tools: MCP_TOOLS,
        },
      };
    }

    if (method === "tools/call") {
      const params = isRecord(req.params) ? req.params : {};
      const name = typeof params.name === "string" ? params.name : "";
      const args = isRecord(params.arguments) ? params.arguments : {};
      const toolResult = await this.callTool(name, args);
      return {
        jsonrpc: "2.0",
        id: req.id ?? null,
        result: toolResult,
      };
    }

    if (!hasId) return null;
    return {
      jsonrpc: "2.0",
      id: req.id ?? null,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  private async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
    try {
      if (name === "list_soundings") {
        const cwd = typeof args.cwd === "string" ? args.cwd : undefined;
        const store = this.getStore(cwd);
        let records = store.listAll();
        if (args.actionable_only === true) {
          records = records.filter((r) => r.status === "pending" || r.status === "nisi");
        }
        if (typeof args.status === "string" && args.status.trim().length > 0) {
          records = records.filter((r) => r.status === args.status);
        }
        const counts = computeCounts(store.listAll());
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  counts,
                  records: records.map(formatRecordForMcp),
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      if (name === "get_sounding") {
        const soundingId = typeof args.sounding_id === "string" ? args.sounding_id.trim() : "";
        if (!soundingId) {
          return {
            content: [{ type: "text", text: "Error: sounding_id is required." }],
            isError: true,
          };
        }
        const cwd = typeof args.cwd === "string" ? args.cwd : undefined;
        const store = this.getStore(cwd);
        const rec = store.resolve(soundingId);
        if (!rec) {
          return {
            content: [{ type: "text", text: `Sounding "${soundingId}" not found.` }],
            isError: true,
          };
        }
        return {
          content: [{ type: "text", text: JSON.stringify(formatRecordForMcp(rec), null, 2) }],
        };
      }

      if (name === "take_sounding") {
        return await this.handleTakeSounding(args);
      }

      return {
        content: [{ type: "text", text: `Unknown tool "${name}".` }],
        isError: true,
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        isError: true,
      };
    }
  }

  private async handleTakeSounding(
    args: Record<string, unknown>,
  ): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }> {
    const question = typeof args.question === "string" ? args.question.trim() : "";
    if (!question) {
      return {
        content: [{ type: "text", text: "Error: question is required." }],
        isError: true,
      };
    }
    if (!Array.isArray(args.options) || args.options.length === 0) {
      return {
        content: [{ type: "text", text: "Error: options must contain at least one choice." }],
        isError: true,
      };
    }

    const options: SoundingOption[] = [];
    const ids = new Set<string>();
    for (const item of args.options) {
      if (!isRecord(item) || typeof item.id !== "string" || typeof item.label !== "string") {
        return {
          content: [{ type: "text", text: "Error: each option must have string id and label." }],
          isError: true,
        };
      }
      const trimmedId = item.id.trim();
      if (!trimmedId || trimmedId === "__custom__" || ids.has(trimmedId)) {
        return {
          content: [{ type: "text", text: `Error: invalid or duplicate option id "${item.id}".` }],
          isError: true,
        };
      }
      ids.add(trimmedId);
      options.push({
        id: trimmedId,
        label: item.label.trim(),
        ...(typeof item.description === "string" ? { description: item.description } : {}),
        ...(typeof item.preview === "string" ? { preview: item.preview } : {}),
        ...(item.anchor === "top" || item.anchor === "bottom"
          ? { anchor: item.anchor }
          : {}),
      });
    }

    if (typeof args.reversible !== "boolean") {
      return {
        content: [{ type: "text", text: "Error: reversible boolean is required." }],
        isError: true,
      };
    }

    const recommendedId =
      typeof args.recommended_id === "string" && ids.has(args.recommended_id)
        ? args.recommended_id
        : undefined;
    const recommendedIds = Array.isArray(args.recommended_ids)
      ? args.recommended_ids.filter((id): id is string => typeof id === "string" && ids.has(id))
      : undefined;
    const reversibleDefaultId =
      args.reversible &&
      typeof args.reversible_default_id === "string" &&
      ids.has(args.reversible_default_id)
        ? args.reversible_default_id
        : undefined;
    const reversibleDefaultIds =
      args.reversible && Array.isArray(args.reversible_default_ids)
        ? args.reversible_default_ids.length === 0
          ? []
          : (() => {
              const filtered = args.reversible_default_ids.filter(
                (id): id is string => typeof id === "string" && ids.has(id),
              );
              return filtered.length > 0 ? filtered : undefined;
            })()
        : undefined;
    const allowMultiple = args.allow_multiple === true;
    const minSelections =
      typeof args.min_selections === "number" && Number.isFinite(args.min_selections)
        ? args.min_selections
        : undefined;
    const maxSelections =
      typeof args.max_selections === "number" && Number.isFinite(args.max_selections)
        ? args.max_selections
        : undefined;
    const randomizeOptions =
      typeof args.randomize_options === "boolean" ? args.randomize_options : undefined;
    const petname =
      typeof args.petname === "string" && args.petname.trim().length > 0
        ? args.petname.trim()
        : undefined;
    const amendsId =
      typeof args.amends_id === "string" && args.amends_id.trim().length > 0
        ? args.amends_id.trim()
        : typeof args.supersedes_id === "string" && args.supersedes_id.trim().length > 0
          ? args.supersedes_id.trim()
          : undefined;
    const completedIds = Array.isArray(args.completed_ids)
      ? args.completed_ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : undefined;

    const cwd = typeof args.cwd === "string" && args.cwd.trim().length > 0
      ? args.cwd
      : this.defaultCwd;
    const prefs = loadSoundingsPreferences({
      cwd,
      ...(this.agentDir !== undefined ? { agentDir: this.agentDir } : {}),
      env: this.env,
    });
    const store = this.getStore(cwd);
    const timeoutMs =
      typeof args.timeout_ms === "number" && Number.isFinite(args.timeout_ms) && args.timeout_ms >= 0
        ? args.timeout_ms
        : 120_000;
    const authoredBy = resolveRuntimeSeatAuthor(
      typeof args.authored_by === "string" ? args.authored_by : undefined,
      this.env,
    );
    const visibility: SoundingVisibility =
      args.visibility === "session" ? "session" : "workspace";

    const record = store.create({
      source: "mcp",
      requester: "soundings-mcp",
      originatorKind: "worker",
      ...(authoredBy !== undefined ? { authoredBy } : {}),
      visibility,
      ...(petname !== undefined ? { petname } : {}),
      ...(amendsId !== undefined ? { amendsId } : {}),
      ...(completedIds !== undefined ? { completedIds } : {}),
      question,
      ...(typeof args.context === "string" ? { context: args.context } : {}),
      options,
      ...(recommendedId !== undefined ? { recommendedId } : {}),
      ...(recommendedIds && recommendedIds.length > 0 ? { recommendedIds } : {}),
      ...(typeof args.rationale === "string" ? { rationale: args.rationale } : {}),
      ...(typeof args.confidence === "string" ? { confidence: args.confidence } : {}),
      ...(typeof args.if_wrong === "string" ? { ifWrong: args.if_wrong } : {}),
      reversible: args.reversible,
      ...(reversibleDefaultId !== undefined ? { reversibleDefaultId } : {}),
      ...(reversibleDefaultIds !== undefined
        ? { reversibleDefaultIds }
        : {}),
      ...(typeof args.reversal_plan === "string" ? { reversalPlan: args.reversal_plan } : {}),
      timeoutMs,
      ...(allowMultiple ? { allowMultiple: true } : {}),
      ...(minSelections !== undefined ? { minSelections } : {}),
      ...(maxSelections !== undefined ? { maxSelections } : {}),
      ...(randomizeOptions !== undefined
        ? { randomizeOptions }
        : prefs.randomizeOptions
          ? { randomizeOptions: true }
          : {}),
      ...(prefs.allowOther === false ? { allowOther: false } : {}),
      ...(prefs.enableNote === false ? { enableNote: false } : {}),
      ...(prefs.enableDefer === false ? { enableDefer: false } : {}),
    });

    const shouldWait = args.wait === true && timeoutMs > 0;
    if (shouldWait) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const current = store.get(record.id);
        if (
          current &&
          (current.status === "absolute" ||
            current.status === "overridden" ||
            current.status === "cancelled")
        ) {
          return {
            content: [{ type: "text", text: JSON.stringify(formatRecordForMcp(current), null, 2) }],
          };
        }
        await sleep(Math.min(this.pollIntervalMs, Math.max(10, deadline - Date.now())));
      }
    }

    if (record.reversible && record.allowMultiple && record.reversibleDefaultIds !== undefined) {
      const defaulted = store.markDefaultedMulti(record.id, record.reversibleDefaultIds);
      return {
        content: [
          {
            type: "text",
            text:
              `PROVISIONAL (nisi) DEFAULT ADOPTED — NOT HUMAN APPROVAL.\n` +
              JSON.stringify(formatRecordForMcp(defaulted), null, 2),
          },
        ],
      };
    }

    if (record.reversible && record.reversibleDefaultId !== undefined) {
      const defOpt = options.find((o) => o.id === record.reversibleDefaultId)!;
      const defaulted = store.markDefaulted(record.id, defOpt.id, defOpt.label);
      return {
        content: [
          {
            type: "text",
            text:
              `PROVISIONAL (nisi) DEFAULT ADOPTED — NOT HUMAN APPROVAL.\n` +
              JSON.stringify(formatRecordForMcp(defaulted), null, 2),
          },
        ],
      };
    }

    return {
      content: [
        {
          type: "text",
          text:
            `QUEUED AS PENDING IN /soundings (soundingId: ${record.id}).\n` +
            JSON.stringify(formatRecordForMcp(record), null, 2),
        },
      ],
    };
  }
}

export function runStdioMcpServer(options: McpServerOptions = {}): void {
  const server = new SoundingsMcpServer(options);
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        })}\n`,
      );
      return;
    }

    void server.handleMessage(parsed).then((response) => {
      if (response !== null) {
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
    });
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runStdioMcpServer();
}
