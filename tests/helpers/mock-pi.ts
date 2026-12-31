import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import piSoundingsExtension, { type PiSoundingsOptions } from "../../src/index.ts";

export interface EmittedBusEvent {
  channel: string;
  data: unknown;
}

export interface SentMessage {
  message: {
    customType: string;
    content: string | unknown;
    display: boolean;
    details?: unknown;
  };
  options?: {
    triggerTurn?: boolean;
    deliverAs?: "steer" | "followUp" | "nextTurn";
  };
}

export interface NotificationRecord {
  message: string;
  type?: "info" | "warning" | "error";
}

export interface CustomOverlaySession {
  component: Component & { dispose?(): void; handleInput?(data: string): void };
  render(width?: number): readonly string[];
  sendKey(data: string): void;
  typeText(text: string): void;
}

export interface MockHarnessOptions extends PiSoundingsOptions {
  cwd?: string;
  sessionId?: string;
  hasUI?: boolean;
  mode?: ExtensionContext["mode"];
  terminalRows?: number;
}

export function createTempAgentDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pi-soundings-test-"));
}

export function createMockTheme() {
  return {
    fg: (_color: string, text: string) => text,
    bg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  };
}

export function createMockTui(terminalRows?: number): TUI {
  return {
    requestRender: () => {},
    ...(terminalRows !== undefined ? { terminal: { rows: terminalRows } } : {}),
  } as unknown as TUI;
}

export function createMockPiHarness(opts: MockHarnessOptions = {}) {
  const agentDir = opts.agentDir ?? createTempAgentDir();
  const cwd = opts.cwd ?? "/tmp/pi-soundings-workspace";
  const sessionId = opts.sessionId ?? "sess-soundings-test";
  let hasUI = opts.hasUI ?? true;
  let mode: ExtensionContext["mode"] = opts.mode ?? "tui";
  let leafId: string | null = null;
  let branchEntries: SessionEntry[] = [];

  const handlers = new Map<string, Array<(event: unknown, ctx: ExtensionContext) => unknown>>();
  const busListeners = new Map<string, Array<(data: unknown) => void>>();
  const tools = new Map<string, {
    name: string;
    description: string;
    parameters: unknown;
    execute: (
      toolCallId: string,
      params: unknown,
      signal: AbortSignal | undefined,
      onUpdate: unknown,
      ctx: ExtensionContext,
    ) => Promise<any>;
  }>();
  const commands = new Map<string, {
    description?: string;
    getArgumentCompletions?: (prefix: string) => unknown;
    handler: (args: string, ctx: ExtensionContext) => Promise<void>;
  }>();

  const emittedEvents: EmittedBusEvent[] = [];
  const sentMessages: SentMessage[] = [];
  const statusPills = new Map<string, string | undefined>();
  const notifications: NotificationRecord[] = [];

  let activeCustomDriver: ((session: CustomOverlaySession) => void | Promise<void>) | undefined;
  let selectImpl: ((title: string, options: string[], opts?: unknown) => Promise<string | undefined>) | undefined;
  let inputImpl: ((title: string, placeholder?: string) => Promise<string | undefined>) | undefined;
  const terminalInputHandlers = new Set<(data: string) => unknown>();

  const ui = {
    select: async (title: string, options: string[], dialogOpts?: unknown) => {
      if (selectImpl) return selectImpl(title, options, dialogOpts);
      return undefined;
    },
    confirm: async () => false,
    input: async (title: string, placeholder?: string) => {
      if (inputImpl) return inputImpl(title, placeholder);
      return undefined;
    },
    notify: (message: string, type?: "info" | "warning" | "error") => {
      notifications.push(type !== undefined ? { message, type } : { message });
    },
    onTerminalInput: (handler: (data: string) => unknown) => {
      terminalInputHandlers.add(handler);
      return () => {
        terminalInputHandlers.delete(handler);
      };
    },
    setStatus: (key: string, text: string | undefined) => {
      statusPills.set(key, text);
    },
    setWorkingMessage: () => {},
    setWorkingVisible: () => {},
    setWorkingIndicator: () => {},
    setHiddenThinkingLabel: () => {},
    setWidget: () => {},
    setFooter: () => {},
    setHeader: () => {},
    setTitle: () => {},
    pasteToEditor: () => {},
    setEditorText: () => {},
    getEditorText: () => "",
    editor: async () => undefined,
    addAutocompleteProvider: () => {},
    setEditorComponent: () => {},
    getEditorComponent: () => undefined,
    theme: createMockTheme(),
    getAllThemes: () => [],
    getTheme: () => undefined,
    setTheme: () => ({ success: true }),
    getToolsExpanded: () => false,
    setToolsExpanded: () => {},
    custom: async <T,>(
      factory: (
        tui: TUI,
        theme: any,
        kb: any,
        done: (result: T) => void,
      ) => (Component & { dispose?(): void; handleInput?(data: string): void }) | Promise<Component & { dispose?(): void; handleInput?(data: string): void }>,
    ): Promise<T> => {
      return new Promise<T>((resolve) => {
        let settled = false;
        let comp: (Component & { dispose?(): void; handleInput?(data: string): void }) | undefined;
        const done = (result: T): void => {
          if (settled) return;
          settled = true;
          comp?.dispose?.();
          resolve(result);
        };

        Promise.resolve(factory(createMockTui(opts.terminalRows), createMockTheme(), {}, done)).then((c) => {
          comp = c;
          const session: CustomOverlaySession = {
            component: c,
            render: (width = 80) => c.render(width),
            sendKey: (data: string) => c.handleInput?.(data),
            typeText: (text: string) => {
              for (const ch of text) {
                c.handleInput?.(ch);
              }
            },
          };
          if (activeCustomDriver) {
            void activeCustomDriver(session);
          }
        });
      });
    },
  };

  function makeCtx(): ExtensionContext {
    return {
      ui: ui as unknown as ExtensionContext["ui"],
      mode,
      hasUI,
      cwd,
      sessionManager: {
        getSessionId: () => sessionId,
        getLeafId: () => leafId,
        getBranch: () => branchEntries,
      } as unknown as ExtensionContext["sessionManager"],
      modelRegistry: {} as ExtensionContext["modelRegistry"],
      model: undefined,
      scopedModels: [],
      isIdle: () => true,
      isProjectTrusted: () => true,
      signal: undefined,
      abort: () => {},
      hasPendingMessages: () => false,
      shutdown: () => {},
      getContextUsage: () => undefined,
      compact: () => {},
      getSystemPrompt: () => "",
    };
  }

  const events = {
    emit(channel: string, data: unknown) {
      emittedEvents.push({ channel, data });
      const list = busListeners.get(channel) ?? [];
      for (const fn of [...list]) {
        fn(data);
      }
    },
    on(channel: string, handler: (data: unknown) => void) {
      const list = busListeners.get(channel) ?? [];
      list.push(handler);
      busListeners.set(channel, list);
      return () => {
        const cur = busListeners.get(channel) ?? [];
        busListeners.set(
          channel,
          cur.filter((h) => h !== handler),
        );
      };
    },
  };

  const pi = {
    on(event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
    registerTool(tool: any) {
      tools.set(tool.name, tool);
    },
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
    sendMessage(message: any, options?: any) {
      sentMessages.push(options !== undefined ? { message, options } : { message });
    },
    events,
  } as unknown as ExtensionAPI;

  piSoundingsExtension(pi, {
    ...opts,
    env: opts.env ?? {},
    agentDir,
  });

  return {
    agentDir,
    cwd,
    sessionId,
    pi,
    handlers,
    tools,
    commands,
    emittedEvents,
    sentMessages,
    statusPills,
    notifications,
    makeCtx,
    setHasUI(value: boolean) {
      hasUI = value;
    },
    setMode(value: ExtensionContext["mode"]) {
      mode = value;
    },
    setBranchState(nextLeafId: string | null, nextEntries: SessionEntry[]) {
      leafId = nextLeafId;
      branchEntries = nextEntries;
    },
    setCustomDriver(driver: ((session: CustomOverlaySession) => void | Promise<void>) | undefined) {
      activeCustomDriver = driver;
    },
    setSelectImpl(fn: typeof selectImpl) {
      selectImpl = fn;
    },
    setInputImpl(fn: typeof inputImpl) {
      inputImpl = fn;
    },
    emitBus(channel: string, data: unknown) {
      events.emit(channel, data);
    },
    sendTerminalInput(data: string) {
      for (const h of [...terminalInputHandlers]) {
        h(data);
      }
    },
    terminalInputHandlerCount() {
      return terminalInputHandlers.size;
    },
    async fire(eventName: string, eventPayload: unknown) {
      const list = handlers.get(eventName) ?? [];
      const ctx = makeCtx();
      const results: unknown[] = [];
      for (const fn of list) {
        results.push(await fn(eventPayload, ctx));
      }
      return results;
    },
    async executeTakeSounding(params: unknown, signal?: AbortSignal) {
      const tool = tools.get("take_sounding");
      if (!tool) throw new Error("take_sounding tool not registered");
      return tool.execute("call-1", params, signal, undefined, makeCtx());
    },
    async executeTool(name: string, params: unknown, signal?: AbortSignal) {
      const tool = tools.get(name);
      if (!tool) throw new Error(`tool "${name}" not registered`);
      return tool.execute(`call-${name}`, params, signal, undefined, makeCtx());
    },
    async runCommand(name: string, args = "") {
      const cmd = commands.get(name);
      if (!cmd) throw new Error(`command /${name} not registered`);
      return cmd.handler(args, makeCtx());
    },
  };
}
