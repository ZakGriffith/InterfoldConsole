"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BatchExport } from "./BatchExport";
import { softwarePill, statusPill } from "./FleetTable";
import { PeerIdCard } from "./PeerIdCard";
import { RequirementsList } from "./RequirementsNote";
import { AddressLink, Badge, CommandBlock, Dl, Field, Note } from "./ui";
import { type Address, zeroAddress } from "viem";
import { useBytecode, useEnsAddress } from "wagmi";
import { useOperatorStatus } from "~~/hooks/interfold/useFleetStatus";
import { useNodeProbe } from "~~/hooks/interfold/useNodeProbe";
import { useOwnerFunds } from "~~/hooks/interfold/useOwnerFunds";
import { useRegistryParams } from "~~/hooks/interfold/useRegistryParams";
import { planOnboarding } from "~~/utils/interfold/batch";
import { CHAIN_ID } from "~~/utils/interfold/contracts";
import {
  fmtEth,
  fmtTokens,
  isContractCode,
  maxBig,
  parseCountInput,
  safeNormalize,
  toChecksum,
} from "~~/utils/interfold/format";

export const YOUR_NODE_KEY = "interfold.yournode.offline";

const useAddressInput = (initial = "") => {
  const [input, setInput] = useState(initial);
  const ens = input.trim().toLowerCase().endsWith(".eth") ? input.trim() : undefined;
  const { data: ensAddr, isLoading } = useEnsAddress({
    name: safeNormalize(ens),
    chainId: 1,
    query: { enabled: !!ens },
  });
  const resolved = toChecksum(input.trim()) ?? (ensAddr ? toChecksum(ensAddr) : null);
  const invalid = input.trim() !== "" && !resolved && !isLoading;
  return { input, setInput, resolved, invalid };
};

/**
 * "Set up a node": paste the operator key, see its on-chain state, get the Safe batch file. No
 * wallet needed. Whoever holds the bond owner wallet sends the steps from the Fleet page.
 */
export const OfflineNode = () => {
  const op = useAddressInput();
  const ownerIn = useAddressInput();
  const [ticketsIn, setTicketsIn] = useState("1");

  // ?op=0x… (or ENS) prefills the node so a link can be shared; otherwise the last pasted key is restored.
  useEffect(() => {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("op");
      const v = fromUrl ?? localStorage.getItem(YOUR_NODE_KEY);
      if (v) op.setInput(v);
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      if (op.resolved) localStorage.setItem(YOUR_NODE_KEY, op.resolved);
    } catch {
      /* ignore */
    }
  }, [op.resolved]);

  const { data: params } = useRegistryParams();
  const operator = op.resolved ?? undefined;
  const status = useOperatorStatus(operator);
  const s = status.data;
  const onChainOwner: Address | undefined = s && s.bondOwner !== zeroAddress ? s.bondOwner : undefined;
  const owner: Address | undefined = onChainOwner ?? ownerIn.resolved ?? undefined;
  const { data: funds } = useOwnerFunds(owner);
  const { data: ownerCode } = useBytecode({ address: owner, chainId: CHAIN_ID, query: { enabled: !!owner } });
  // Only a contract owner (a Safe) takes a Transaction Builder file; a plain key sends from the Fleet page.
  const ownerIsContract = isContractCode(ownerCode);
  const ownerIsPlainKey = !!owner && ownerCode !== undefined && !ownerIsContract;

  const minTickets = params ? maxBig(1n, params.minTicketBalance) : 1n;
  // 0 is allowed: bond and register now, buy tickets later (the node stays inactive until it has some).
  const ticketsWanted = parseCountInput(ticketsIn) ?? minTickets;
  const plan = useMemo(
    () =>
      operator && s
        ? planOnboarding(owner ?? zeroAddress, [{ operator, status: s, ticketsWanted }], params, funds, {
            assumeAuthorized: true,
          })
        : undefined,
    [operator, s, owner, params, funds, ticketsWanted],
  );
  const pill = s
    ? statusPill(s, owner ?? zeroAddress, params?.requiredCiphernodeBond, params?.minTicketBalance)
    : undefined;
  const cli = `interfold ciphernode set-bond-owner --owner ${owner ?? "<bond-owner-address>"}`;
  const lowEth = !!s && s.ethBalance < 10n ** 16n;
  const probe = useNodeProbe();
  const sw = operator ? softwarePill(probe.byOperator[operator.toLowerCase()], probe.report, probe.stale) : undefined;

  return (
    <main className="if-main" style={{ gap: 28 }}>
      <header className="if-guide__head">
        <div className="if-eyebrow">Set up a node</div>
        <h1 className="if-guide__title">Paste your operator key. See what the node still needs.</h1>
        <p className="if-guide__lede">
          No wallet needed. The console reads the node on-chain and works out what its bond owner still has to do. A
          Safe gets a file its signers import to bond, register and buy tickets in one transaction; a plain wallet sends
          the steps from the Fleet page.
        </p>
      </header>

      <section className="if-card">
        <div className="if-fields">
          <Field
            label="Operator key (the address your node signs with)"
            value={op.input}
            onChange={op.setInput}
            placeholder="0x…"
            invalid={op.invalid}
            hint={op.invalid ? "Not a valid address or ENS name." : "On the node: interfold wallet get"}
          />
          <Field
            label="Tickets to buy"
            value={ticketsIn}
            onChange={setTicketsIn}
            placeholder="1"
            invalid={ticketsIn.trim() !== "" && parseCountInput(ticketsIn) === null}
            hint={
              params
                ? `${fmtTokens(params.ticketPrice, "sUSDS")} each, at least ${minTickets.toString()} to go active. 0 is fine: bond and register now, buy tickets later.`
                : undefined
            }
          />
        </div>
      </section>

      {operator && (
        <section className="if-card">
          <header className="if-card__head" style={{ marginBottom: 12 }}>
            <div className="if-actions">
              <AddressLink address={operator} full />
              {status.isLoading && <span className="if-spinner" />}
            </div>
            {pill && <Badge kind={pill.kind}>{pill.label}</Badge>}
          </header>
          <Dl
            items={[
              [
                "Bond owner",
                onChainOwner ? (
                  <AddressLink address={onChainOwner} />
                ) : (
                  <span className="if-dl__muted">not set yet</span>
                ),
              ],
              [
                "Bond",
                <span key="b" className="if-mono">
                  {fmtTokens(s?.bond, "FOLD")}
                </span>,
              ],
              ["Registered", s ? (s.isRegistered ? "Yes" : "No") : "-"],
              [
                "Tickets",
                <span key="t" className="if-mono">
                  {s ? s.availableTickets.toString() : "-"}
                </span>,
              ],
              ["Eligible for sortition (on-chain)", s ? (s.isActive ? "Yes" : "No") : "-"],
              [
                "Software (probe)",
                sw && !s?.exitInProgress ? (
                  <span key="sw" className="if-actions" style={{ gap: 6 }} title={sw.title}>
                    <Badge kind={sw.kind}>{sw.label}</Badge>
                    {sw.sub && <span className="if-stat__sub">{sw.sub}</span>}
                  </span>
                ) : (
                  "-"
                ),
              ],
              [
                "Hot wallet ETH",
                <span key="e" className="if-mono" style={lowEth ? { color: "var(--if-bad-ink)" } : undefined}>
                  {fmtEth(s?.ethBalance)}
                  {lowEth ? " · top up" : ""}
                </span>,
              ],
            ]}
          />
          {s && !onChainOwner && (
            <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 12 }}>
              <Note kind="warn">
                This node has not authorized a bond owner yet. Enter the wallet or Safe that will fund it, then run this
                on the node (sent by the operator key; needs a little ETH):
              </Note>
              <div className="if-fields">
                <Field
                  label="Bond owner (the wallet or Safe that will fund this node)"
                  value={ownerIn.input}
                  onChange={ownerIn.setInput}
                  placeholder="0x… or name.eth"
                  invalid={ownerIn.invalid}
                  hint={
                    ownerIn.invalid
                      ? "Not a valid address or ENS name."
                      : "Needed for the simulation and balance checks."
                  }
                />
              </div>
              <CommandBlock command={cli} />
            </div>
          )}
        </section>
      )}

      {operator && s && <PeerIdCard operator={operator} bondOwner={onChainOwner} />}

      {operator && s && params && (
        <>
          <RequirementsList
            nodeEth={s.ethBalance}
            owner={owner}
            params={params}
            funds={funds}
            foldNeeded={plan?.totalFold}
            susdsNeeded={plan?.totalSusds}
            tickets={plan && params.ticketPrice > 0n ? plan.totalSusds / params.ticketPrice : undefined}
            compact
          />
          {plan && ownerIsPlainKey && plan.calls.length > 0 && (
            <Note>
              The bond owner is a plain wallet, not a Safe, so there is no batch file to import. Connect it on the Fleet
              page and send the {plan.calls.length} remaining step{plan.calls.length === 1 ? "" : "s"} one transaction
              at a time.
            </Note>
          )}
          {plan && ownerIsPlainKey && plan.calls.length === 0 && <Note>Nothing left to do for this node.</Note>}
          {plan && !ownerIsPlainKey && (
            <BatchExport
              calls={plan.calls}
              owner={owner}
              funds={funds}
              totalFold={plan.totalFold}
              totalSusds={plan.totalSusds}
              batchName={`interfold-onboard-${operator.slice(0, 10)}`}
            />
          )}
        </>
      )}

      <div className="if-actions" style={{ justifyContent: "space-between" }}>
        <span className="if-stat__sub">
          {ownerIsPlainKey
            ? "Holding the bond owner wallet, or the node's hot wallet? Connect it on the Fleet page to send the steps."
            : "Holding the bond owner wallet yourself, or the node's hot wallet? The Fleet page sends the steps directly instead of exporting a file."}
        </span>
        <Link href="/" className={`if-btn if-btn--sm ${ownerIsPlainKey ? "if-btn--primary" : "if-btn--ghost"}`}>
          Open Fleet
        </Link>
      </div>
    </main>
  );
};
