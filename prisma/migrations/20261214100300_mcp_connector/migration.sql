-- Generic MCP bridge connector (allowlisted read tools on a remote MCP server). Enum value only; expand-only.
ALTER TYPE "ObservabilityConnectionKind" ADD VALUE IF NOT EXISTS 'MCP';
