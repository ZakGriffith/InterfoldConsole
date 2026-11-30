"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { e3Pill } from "./e3Duty";
import { AddressLink, Badge, type BadgeKind, Empty, Note } from "./ui";
import { type Address, parseEther } from "viem";
import { useConsole } from "~~/hooks/interfold/ConsoleContext";
import { useDrawOdds } from "~~/hooks/interfold/useDrawOdds";
import { E3_WINDOW_DAYS, useE3Activity } from "~~/hooks/interfold/useE3Activity";
import { type OperatorSource } from "~~/hooks/interfold/useFleet";
import { type OperatorStatus } from "~~/hooks/interfold/useFleetStatus";
import { type ProbeNode, type ProbeReport, ago, useNodeProbe, useProbeRun } from "~~/hooks/interfold/useNodeProbe";
import { fmtEth, fmtTokens, sameAddr } from "~~/utils/interfold/format";
import { fmtOdds } from "~~/utils/interfold/odds";

export const LOW_ETH = parseEther("0.01");

export type StatusPill = { label: string; kind: BadgeKind };

/** Priority: Exit > not owned > needs bond > needs registration > needs tickets > active / registered-inactive. */
export const statusPill = (
  s: OperatorStatus | undefined,
  owner: Address,
  required: bigint | undefined,
  minTickets: bigint | undefined,
): StatusPill => {
  if (!s) return { label: "Loading…", kind: "muted" };
  if (s.exitInProgress) return { label: "Exit in progress", kind: "bad" };
  if (!sameAddr(s.bondOwner, owner))
    return s.bondOwner === "0x0000000000000000000000000000000000000000"
      ? { label: "Waiting for node: set-bond-owner", kind: "warn" }
      : { label: "Not bond-owned by this wallet", kind: "warn" };
  if (required !== undefined && s.bond < required)
    return { label: s.bond > 0n ? "Needs full bond" : "Needs bond", kind: "working" };
  if (!s.isRegistered) return { label: "Needs registration", kind: "working" };
  if (minTickets !== undefined && (s.availableTickets < minTickets || s.availableTickets < 1n))
    return { label: "Needs tickets", kind: "working" };
  if (s.isActive) return { label: "Eligible", kind: "published" };
  return { label: "Registered · inactive", kind: "open" };
};

/**
 * What the probe saw when it last dialed this node's libp2p port. "Eligible" above is on-chain
 * collateral only; this is the closest thing to "is the process up and on the right build".
 */
export const softwarePill = (
  n: ProbeNode | undefined,
  report: ProbeReport | undefined,
  stale: boolean,
): StatusPill & { sub?: string; title?: string } => {
  if (!report) return { label: "no probe data", kind: "muted", title: "probe.json has not been published yet" };
  if (!n || n.ok === null)
    return {
      label: "no peer ID",
      kind: "muted",
      title:
        "Not monitored yet. The operator registers the node's peer ID on the Set up a node page (interfold net get-peer-id).",
    };
  if (stale)
    return {
      label: "probe stale",
      kind: "warn",
      sub: ago(n.checkedAt),
      title: `Last probe ${ago(n.checkedAt)}. GitHub is running the scheduled probe late, so this result is old; the node itself may be fine.`,
    };
  if (!n.ok && report.bootstrap.ok === false && !report.dhtPeers && !report.seeds?.ok)
    return {
      label: "probe offline",
      kind: "muted",
      sub: ago(n.checkedAt),
      title:
        "The probe could not join the peer network this run (the Interfold bootstrap peer and every previously reached node were silent), so this says nothing about the node.",
    };
  if (!n.ok && n.stage === "lookup")
    return {
      label: "not on network",
      kind: "bad",
      sub: ago(n.checkedAt),
      title:
        "No peer on the network has seen this peer ID. The node is not running, or the registered peer ID is wrong.",
    };
  if (!n.ok && n.stage === "dial")
    return {
      label: "unreachable",
      kind: "bad",
      sub: ago(n.checkedAt),
      title: `The network knows this node, so it is running, but nothing answered from outside: forward its UDP port (9091 by default) on the router and allow it in the host firewall. Dialed: ${[...(n.addrs ?? []), ...(n.tried ?? [])].join(", ") || "none"}`,
    };
  if (!n.ok && n.stage === "identify" && n.error === "connection closed")
    return {
      label: "no answer",
      kind: "bad",
      sub: ago(n.checkedAt),
      title: `The node accepted the connection, then hung up during identify. A node on an older protocol version does this to a current-release peer${report.latestRelease ? `: upgrade it to ${report.latestRelease}` : ""}.`,
    };
  if (!n.ok) return { label: "no answer", kind: "bad", sub: ago(n.checkedAt), title: n.error };
  const v = n.version ?? n.agentVersion ?? "unknown";
  const behind = !!report.latestRelease && !!n.version && n.version !== report.latestRelease;
  // An older release speaks the previous protocol version, so it also fails the network match; that is an upgrade, not a misconfiguration.
  if (n.sameNetwork === false && !behind)
    return { label: `${v} · wrong network`, kind: "bad", sub: ago(n.checkedAt), title: n.agentVersion ?? undefined };
  if (behind)
    return {
      label: `${v} · upgrade to ${report.latestRelease}`,
      kind: n.sameNetwork === false ? "bad" : "warn",
      sub: ago(n.checkedAt),
      title:
        n.sameNetwork === false
          ? `${n.agentVersion ?? v} speaks an older protocol version than ${report.latestRelease}, so the current network will not keep it as a peer.`
          : (n.agentVersion ?? undefined),
    };
  return { label: v, kind: "published", sub: ago(n.checkedAt), title: n.agentVersion ?? undefined };
};

export const needsAttention = (pill: StatusPill) => pill.kind !== "published";
/** The bond owner can act on this node right now (authorized, no exit, something left to do). */
export const batchable = (pill: StatusPill) => pill.kind === "working";

/** The node's label, edited in place: click to type, Enter or blur saves, Escape cancels. */
const RowLabel = ({ value, onSave }: { value: string; onSave: (label: string) => void }) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) ref.current?.focus();
  }, [editing]);
  const commit = () => {
    setEditing(false);
    if (draft.trim() !== value) onSave(draft.trim());
  };
  if (editing)
    return (
      <input
        ref={ref}
        className="if-field__input if-row-label__input"
        value={draft}
        placeholder="Label this node"
        onClick={e => e.stopPropagation()}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setDraft(value);
            setEditing(false);
          }
        }}
      />
    );
  return (
    <button
      type="button"
      className={`if-row-label${value ? "" : " if-row-label--empty"}`}
      title="Edit label (kept in this browser)"
      onClick={e => {
        e.stopPropagation();
        setDraft(value);
        setEditing(true);
      }}
    >
      {value || "+ label"}
    </button>
  );
};

type TableProps = {
  owner: Address;
  operators: Address[];
  sources: Record<string, OperatorSource[]>;
  labels: Record<string, string>;
  statuses: Record<string, OperatorStatus>;
  selected?: Address;
  onSelect: (a: Address) => void;
  batchEnabled: boolean;
  batchSelection: ReadonlySet<string>;
  onToggleBatch: (a: Address) => void;
  onSelectAllBatchable: () => void;
  removeManual: (a: Address) => void;
  setLabel: (a: Address, label: string) => void;
  isDiscovering: boolean;
};

/** One bond owner's nodes. Click a row to open its guide below the lists. */
export const FleetTable = ({
  owner,
  operators,
  sources,
  labels,
  statuses,
  selected,
  onSelect,
  batchEnabled,
  batchSelection,
  onToggleBatch,
  onSelectAllBatchable,
  removeManual,
  setLabel,
  isDiscovering,
}: TableProps) => {
  const { params: p } = useConsole();
  const probe = useNodeProbe();
  const e3 = useE3Activity();
  const showE3 = !!e3.data && !e3.failed;
  const odds = useDrawOdds();

  const pills = Object.fromEntries(
    operators.map(op => [
      op.toLowerCase(),
      statusPill(statuses[op.toLowerCase()], owner, p?.requiredCiphernodeBond, p?.minTicketBalance),
    ]),
  );
  const batchableCount = operators.filter(op => batchable(pills[op.toLowerCase()])).length;

  if (operators.length === 0)
    return (
      <Empty>
        {isDiscovering ? "Scanning the chain for nodes…" : "No node has named this wallet as bond owner yet."}
      </Empty>
    );

  return (
    <div className="if-table-wrap">
      <table className="if-table">
        <thead>
          <tr>
            {batchEnabled && (
              <th title="Tick nodes to batch their remaining steps into one Safe transaction">
                {batchableCount > 1 ? (
                  <button type="button" className="if-link if-th-link" onClick={onSelectAllBatchable}>
                    Batch all
                  </button>
                ) : (
                  "Batch"
                )}
              </th>
            )}
            <th>Node</th>
            <th title="On-chain state from the bonding registry: bond, registration, tickets. Not liveness.">Status</th>
            {probe.report && (
              <th title="What the node answered on the peer network when the probe last found it (every 10 min)">
                Software
              </th>
            )}
            {showE3 && (
              <th
                title={`Where each node stood on the newest E3 (in committee, ticket in, not selected, no ticket), and below it how many committees it was fully selected for in the last ${E3_WINDOW_DAYS} days completed. Hover a cell for the list.`}
              >
                E3 duty
              </th>
            )}
            <th className="if-num">Bond</th>
            <th
              className="if-num"
              title={`Sortition tickets, then the node's chance of a seat in the next E3 if every eligible node enters: ${odds.seats} seats, at most one per bond owner, lowest ticket score wins. A node's chance is its owner's chance times its share of the owner's tickets.`}
            >
              Tickets · odds
            </th>
            <th className="if-num">Hot wallet ETH</th>
          </tr>
        </thead>
        <tbody>
          {operators.map(op => {
            const k = op.toLowerCase();
            const s = statuses[k];
            const pill = pills[k];
            const manualOnly = (sources[k] ?? []).length === 1 && sources[k][0] === "manual";
            const lowEth = s ? s.ethBalance < LOW_ETH : false;
            const sw = softwarePill(probe.byOperator[k], probe.report, probe.stale);
            const duty = e3Pill(e3.byOperator[k] ?? [], e3.latest, e3.data?.e3s.length ?? 0);
            return (
              <tr key={op} className={sameAddr(op, selected) ? "if-row--on" : ""} onClick={() => onSelect(op)}>
                {batchEnabled && (
                  <td onClick={e => e.stopPropagation()} style={{ cursor: "default" }}>
                    <input
                      type="checkbox"
                      aria-label={`Include ${op} in batch`}
                      checked={batchSelection.has(k)}
                      disabled={!batchable(pill)}
                      onChange={() => onToggleBatch(op)}
                    />
                  </td>
                )}
                <td>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    {labels[k] && <RowLabel value={labels[k]} onSave={l => setLabel(op, l)} />}
                    <span className="if-actions" style={{ gap: 6 }}>
                      <AddressLink address={op} />
                      {!labels[k] && <RowLabel value="" onSave={l => setLabel(op, l)} />}
                      {manualOnly && (
                        <button
                          type="button"
                          className="if-btn if-btn--ghost if-btn--xs"
                          title="Remove this manually added node from the list"
                          onClick={e => {
                            e.stopPropagation();
                            removeManual(op);
                          }}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  </div>
                </td>
                <td>
                  <Badge kind={pill.kind}>{pill.label}</Badge>
                </td>
                {/* A node that is exiting is being shut down; its build and liveness are no longer something to act on. */}
                {probe.report &&
                  (s?.exitInProgress ? (
                    <td>-</td>
                  ) : (
                    <td title={sw.title}>
                      <div className="if-cell-inline">
                        <Badge kind={sw.kind}>{sw.label}</Badge>
                        {sw.sub && <span className="if-stat__sub">{sw.sub}</span>}
                      </div>
                    </td>
                  ))}
                {showE3 && (
                  <td title={duty.title}>
                    <div className="if-cell-inline">
                      <Badge kind={duty.kind}>{duty.label}</Badge>
                      {duty.sub && <span className="if-stat__sub">{duty.sub}</span>}
                    </div>
                  </td>
                )}
                <td className="if-num" title={s ? `${s.bond.toString()} wei` : undefined}>
                  {s ? fmtTokens(s.bond) : "-"}
                  {p && <span className="if-stat__of"> / {fmtTokens(p.requiredCiphernodeBond)}</span>}
                </td>
                <td
                  className="if-num"
                  title={
                    odds.byOperator[k] !== undefined && s
                      ? `Draw odds: owner ${fmtOdds(odds.byOwner[s.bondOwner.toLowerCase()])} × this node's ${s.availableTickets.toString()} of the owner's tickets`
                      : s && !s.isActive
                        ? "Not eligible, so not in the draw"
                        : s && s.availableTickets === 0n
                          ? "No tickets, so not in the draw"
                          : undefined
                  }
                >
                  {s ? s.availableTickets.toString() : "-"}
                  {s && odds.ready && (
                    <span className="if-stat__of">
                      {" "}
                      · {odds.byOperator[k] !== undefined ? fmtOdds(odds.byOperator[k]) : "0%"}
                    </span>
                  )}
                </td>
                <td
                  className="if-num"
                  style={lowEth ? { color: "var(--if-bad-ink)" } : undefined}
                  title={lowEth ? "Below 0.01 ETH: the node cannot pay for its duties" : undefined}
                >
                  {s ? fmtEth(s.ethBalance) : "-"}
                  {lowEth && " ⚠"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

/** Scan time plus the two refresh buttons, once for the whole page. */
export const FleetToolbar = ({
  lastScan,
  isDiscovering,
  refetch,
}: {
  lastScan: number;
  isDiscovering: boolean;
  refetch: () => void;
}) => {
  const probe = useNodeProbe();
  const probeRun = useProbeRun(probe.report?.generatedAt);
  return (
    <div className="if-actions" style={{ justifyContent: "flex-end" }}>
      <span className="if-stat__sub">{lastScan ? `scanned ${new Date(lastScan).toLocaleTimeString()}` : ""}</span>
      {probe.report && probeRun.enabled && (
        <button
          type="button"
          className="if-btn if-btn--ghost if-btn--sm"
          onClick={() => probeRun.run()}
          disabled={probeRun.isPending || probeRun.queued}
          title={
            probeRun.error
              ? probeRun.error.message
              : "Runs the GitHub probe now instead of waiting for the 10-minute cron; the Software column updates within about a minute"
          }
        >
          {probeRun.isPending ? <span className="if-spinner" /> : null}
          {probeRun.isPending ? "Starting…" : probeRun.queued ? "Probe queued" : "Re-probe now"}
        </button>
      )}
      {probeRun.error && !probeRun.isPending && <span className="if-action__hint">{probeRun.error.message}</span>}
      <button
        type="button"
        className="if-btn if-btn--ghost if-btn--sm"
        onClick={refetch}
        disabled={isDiscovering}
        title="Re-reads the chain for nodes that named these wallets as bond owner (also runs every 2 minutes)"
      >
        {isDiscovering ? <span className="if-spinner" /> : null}
        {isDiscovering ? "Scanning…" : "Scan for new nodes"}
      </button>
    </div>
  );
};

/** Probe footnote, E3 history and the RPC warning, once under all the lists. */
export const FleetNotes = ({ operators, logsFailed }: { operators: Address[]; logsFailed: boolean }) => {
  const probe = useNodeProbe();
  const odds = useDrawOdds();
  return (
    <>
      {operators.length > 0 && probe.report && (
        <p className="if-stat__sub" style={{ margin: 0 }}>
          Software column: a probe scheduled every 10 minutes looks each registered node up on the peer network and
          reads the version it announces. &quot;No peer ID&quot; means the node is not registered yet; click the row for
          how. Last probe {ago(probe.report.generatedAt)}
          {probe.report.latestRelease ? `, latest release ${probe.report.latestRelease}` : ""}
          {probe.report.bootstrap.ok === false
            ? probe.report.seeds?.ok
              ? `. The Interfold bootstrap peer did not answer; the probe joined the network through ${probe.report.seeds.ok} node${probe.report.seeds.ok === 1 ? "" : "s"} it reached last time.`
              : ". The probe could not join the peer network at all this run, so the column says nothing about the nodes."
            : "."}
          {probe.stale &&
            " The last probe report is older than 45 minutes, so the scheduler that triggers it is running late; the nodes themselves may be fine."}
        </p>
      )}
      <p className="if-stat__sub" style={{ margin: 0 }}>
        E3 duty column: the badge is the node&apos;s part in the newest E3 (every node that is up and holds tickets
        enters the draw; sortition picks the committee). The line under it counts the committees it was selected for in
        the last {E3_WINDOW_DAYS} days and how many of those completed. Every E3 since launch, with its committee,
        timing and payment, is on the{" "}
        <Link href="/e3s" className="if-link">
          E3s tab
        </Link>
        .
      </p>
      <p className="if-stat__sub" style={{ margin: 0 }}>
        {`Draw odds: each E3 seats ${odds.seats} nodes, at most one per bond owner. Every eligible node submits its lowest-scoring ticket and the ${odds.seats} lowest scores win, so an owner's chance grows with the tickets across all its nodes, and inside an owner the seat goes to whichever node drew lowest. Computed as if all ${odds.pool.nodes} eligible nodes (${odds.pool.owners} owners, ${odds.pool.tickets} tickets) enter; nodes that are down miss the draw, which raises everyone else's odds.`}
      </p>
      {logsFailed && (
        <Note kind="warn">
          The RPC refused the event scan, so only Safe history and manually added nodes are listed. Set{" "}
          <code>NEXT_PUBLIC_ALCHEMY_API_KEY</code> for full discovery.
        </Note>
      )}
    </>
  );
};
