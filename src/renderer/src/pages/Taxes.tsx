import './Taxes.css'
import { useState } from 'react'
import type { Account, Cents, FilingStatus, Holding, Settings, TaxFacts } from '@shared/types'
import type { TaxEstimate } from '@shared/tax'
import { Button, ErrorNote, Field, Legend, NumberInput, Page, Panel, Segmented, SegmentBar, Stat, useWidth } from '@ui'
import { useApi, useChange } from '../data'
import { dollars, money, percent, shortDollars, today } from '../format'
import { useNav } from '../nav'
import { Facts, Named } from './CashFlow.parts'
import { estimate, givingFloor, medical } from './Taxes.estimate'

const statusNames: Record<FilingStatus, string> = { single: 'Single', married: 'Married, filing together', head: 'Head of household' }
/** Losses in these accounts never reach a tax return. */
const sheltered = /401|403|457|ira\b|roth|keogh|pension|profit sharing|thrift|retirement|hsa|health|529|education/i

export function Taxes() {
  const thisYear = Number(today().slice(0, 4))
  const [pickedYear, setPickedYear] = useState<'this' | 'last'>('this')
  const year = pickedYear === 'this' ? thisYear : thisYear - 1
  const facts = useApi('getTaxFacts', { year }), settings = useApi('getSettings'), portfolio = useApi('getPortfolio'), accounts = useApi('listAccounts')
  const actions = <Segmented label="Tax year" value={pickedYear} options={[{ value: 'this', label: String(thisYear) }, { value: 'last', label: String(thisYear - 1) }]} onChange={setPickedYear} />
  const error = facts.error ?? settings.error ?? portfolio.error ?? accounts.error
  if (!facts.data || !settings.data || !portfolio.data || !accounts.data) return <Page title="Taxes" actions={actions}><ErrorNote error={error} /></Page>
  if (settings.data.grossSalary === null) return <Page title="Taxes"><ErrorNote error={error} /><AskGross settings={settings.data} takeHome={facts.data.netWages} year={facts.data.year} /></Page>

  const f = facts.data
  const { gross, contributions, items, itemized, medicalSpent, tax } = estimate(f.year, f, settings.data)
  const federal = tax.ordinaryTax + tax.capitalGainsTax
  const parts = [{ name: 'Federal income tax', value: federal, color: 'var(--c1)', text: dollars(federal) }, { name: 'Payroll tax', value: tax.payrollTax, color: 'var(--c2)', text: dollars(tax.payrollTax) }, { name: 'State income tax', value: tax.stateTax, color: 'var(--c3)', text: dollars(tax.stateTax) }]
  const gains = f.realizedShortTerm + f.realizedLongTerm
  const soFar = f.year === thisYear ? 'So far this year' : undefined
  return (
    <Page title="Taxes" actions={actions}>
      <ErrorNote error={error} />
      <Panel>
        <div className="an-lead">
          <div className="an-side">
            <Stat hero label={`Estimated tax for ${f.year}`} value={dollars(tax.total)} note={`${percent(tax.effectiveRate)} of everything you earned`} />
            <Facts rows={parts.map((p) => ({ label: <Named color={p.color}>{p.name}</Named>, value: p.text, note: p.name === 'Payroll tax' ? 'Social Security and Medicare' : undefined }))} />
            <SegmentBar label="Estimated tax" parts={parts} />
            <p className="small muted">This is an estimate and not tax advice.</p>
          </div>
          <Brackets tax={tax} />
        </div>
      </Panel>
      <div className="cols">
        <div className="w6 stack" style={{ gap: 20 }}>
        <Panel title="What went into it">
          <Facts rows={[
            { label: 'Gross pay', value: dollars(gross), note: 'Full year' },
            { label: 'Put into a 401(k)', value: contributions ? `-${dollars(contributions)}` : dollars(0), note: `${percent(settings.data.retirementContributionRate, 0)} of pay` },
            { label: 'Interest', value: money(f.interest), note: soFar },
            { label: 'Dividends', value: money(f.dividends), note: soFar },
            { label: 'Realized gains', value: money(gains), note: gains || f.gainsIncomplete ? `${money(f.realizedLongTerm)} long term, ${money(f.realizedShortTerm)} short term` : 'Nothing sold at a gain or loss' },
            { label: tax.deduction.type === 'standard' ? 'Standard deduction' : 'Itemized deductions', value: `-${dollars(tax.deduction.amount)}` },
            { label: 'Taxable income', value: dollars(tax.taxableIncome) },
            ...(f.taxPayments ? [{ label: 'Tax payments from your accounts', value: money(f.taxPayments), note: 'Not taken off the estimate' }] : [])
          ]} />
          {f.gainsIncomplete && <p className="notice" style={{ marginTop: 12 }}>Some sales had no cost on file, so they are not in the gains above. Your brokerage's 1099-B will have them.</p>}
        </Panel>
        <Deductions tax={tax} items={items} itemized={itemized} medicalSpent={medicalSpent} facts={f} />
        </div>
        <div className="w6 stack" style={{ gap: 20 }}>
        <Numbers key={JSON.stringify(settings.data)} settings={settings.data} notes={`Dividends count as qualified. ${f.year < 2026 ? `Uses your pay from settings and the 2026 brackets, the oldest on file, so ${f.year} is less exact. ` : ''}State tax is one flat rate on the same taxable income.`} />
        <Losses holdings={portfolio.data.holdings} accounts={accounts.data} realized={gains} />
        </div>
      </div>
    </Page>
  )
}

function AskGross({ settings, takeHome, year }: { settings: Settings; takeHome: Cents; year: number }) {
  const [gross, setGross] = useState<Cents | null>(null)
  const save = useChange('saveSettings')
  return (
    <Panel title="What is your yearly pay before anything is taken out?">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (gross) save.mutate([{ grossSalary: gross }]) }}>
        <p className="muted" style={{ maxWidth: '64ch' }}>{takeHome > 0 ? `${money(takeHome)} in paychecks reached your accounts in ${year}, but that is after tax, insurance and retirement savings.` : 'Paychecks reach your account after tax, insurance and retirement savings.'} Tax is worked out on the full amount, which is on your offer letter or pay stub.</p>
        <div className="an-ask"><Field label="Gross pay a year"><NumberInput unit="cents" min={0} value={gross} onChange={setGross} /></Field><Button type="submit" look="primary" disabled={!gross || save.isPending}>Estimate my tax</Button></div>
        <p className="small faint">Filing as {statusNames[settings.filingStatus].toLowerCase()}. You can change that on the next screen.</p>
        <ErrorNote error={save.error} />
      </form>
    </Panel>
  )
}

function Numbers({ settings, notes }: { settings: Settings; notes: string }) {
  const [draft, setDraft] = useState({ grossSalary: settings.grossSalary, retirementContributionRate: settings.retirementContributionRate, filingStatus: settings.filingStatus, stateTaxRate: settings.stateTaxRate })
  const save = useChange('saveSettings')
  const changed = (Object.keys(draft) as (keyof typeof draft)[]).some((k) => draft[k] !== settings[k])
  return (
    <Panel title="Your numbers">
      <form className="an-tax-form" onSubmit={(e) => { e.preventDefault(); if (changed) save.mutate([draft]) }}>
        <Field label="Gross pay a year"><NumberInput unit="cents" min={0} value={draft.grossSalary} onChange={(grossSalary) => setDraft({ ...draft, grossSalary })} /></Field>
        <Field label="Share put into a 401(k)"><NumberInput unit="percent" min={0} max={1} value={draft.retirementContributionRate} onChange={(retirementContributionRate) => setDraft({ ...draft, retirementContributionRate })} /></Field>
        <Field label="Filing status"><select className="input" value={draft.filingStatus} onChange={(e) => { const next = (Object.keys(statusNames) as FilingStatus[]).find((s) => s === e.target.value); if (next) setDraft({ ...draft, filingStatus: next }) }}>{Object.entries(statusNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="State income tax rate"><NumberInput unit="percent" min={0} max={.2} value={draft.stateTaxRate} onChange={(stateTaxRate) => setDraft({ ...draft, stateTaxRate })} /></Field>
        <div className="wide row spread" style={{ alignItems: 'flex-start' }}><p className="small muted">{notes}</p><Button type="submit" look="primary" disabled={!changed || save.isPending}>Save changes</Button></div>
        {save.error && <div className="wide"><ErrorNote error={save.error} /></div>}
      </form>
    </Panel>
  )
}

/** Width is income and height is the rate, so the filled area is the federal tax on ordinary income. */
function Brackets({ tax }: { tax: TaxEstimate }) {
  const [ref, width] = useWidth()
  const height = 300, left = 4, bottom = height - 44, top = 42
  const landed = tax.brackets.reduce((t, b) => t + b.income, 0)
  const at = Math.max(0, tax.brackets.findLastIndex((b) => landed >= b.from))
  const untaxed = tax.deduction.amount
  const here = tax.brackets[at], next = tax.brackets[at + 1]
  const end = untaxed + (here?.to ? here.to + (next?.to && at < 3 ? (next.to - next.from) * .25 : (here.to - here.from) * .1) : Math.max(landed * 1.15, 1))
  const right = Math.max(left + 1, width - 4)
  const x = (income: number) => left + (Math.min(income, end) / end) * (right - left)
  const shownBrackets = tax.brackets.filter((b) => untaxed + b.from < end)
  const topRate = Math.max(...shownBrackets.map((b) => b.rate), .1)
  const y = (rate: number) => bottom - (rate / topRate) * (bottom - top)
  const room = here?.to ? here.to - landed : null
  return (
    <div className="stack">
      <div><h2>Where your income lands</h2><p className="small muted">Wider is more income and taller is a higher rate, so the filled area is your federal income tax. {tax.marginalRate > 0 ? `The next dollar of pay is taxed at ${percent(tax.marginalRate, 0)}.` : 'The next dollar of pay is still untaxed.'}{room !== null && tax.marginalRate > 0 && next ? ` The ${percent(next.rate, 0)} rate starts ${dollars(room)} from here.` : ''}</p></div>
      <div className="chart an-steps" ref={ref} style={{ minHeight: height }}>{width > 0 && (
        <svg height={height} role="img" aria-label={`Federal brackets: ${tax.brackets.filter((b) => b.income > 0).map((b) => `${dollars(b.income)} at ${percent(b.rate, 0)}`).join(', ')}`}>
          <rect x={x(0)} y={bottom - 5} width={Math.max(0, x(untaxed) - x(0) - 2)} height={5} rx={2} fill="var(--c-other)"><title>{`${dollars(untaxed)} is not taxed`}</title></rect>
          {x(untaxed) - x(0) > 56 && <text x={x(untaxed / 2)} y={bottom - 14} textAnchor="middle">Untaxed</text>}
          {shownBrackets.map((b) => {
            const from = untaxed + b.from, to = untaxed + Math.min(b.to ?? Infinity, end), filled = Math.min(to, from + b.income)
            const w = Math.max(0, x(to) - x(from) - 2), wide = x(to) - x(from)
            return <g key={b.rate}>
              <rect x={x(from)} y={y(b.rate)} width={w} height={bottom - y(b.rate)} rx={3} fill="var(--wash)" />
              {b.income > 0 && <rect x={x(from)} y={y(b.rate)} width={Math.max(1.5, Math.min(w, x(filled) - x(from)))} height={bottom - y(b.rate)} rx={3} fill="var(--c1)"><title>{`${dollars(b.income)} taxed at ${percent(b.rate, 0)} is ${dollars(b.income * b.rate)}`}</title></rect>}
              {wide > 34 && <text className="rate" x={x(from) + 2} y={y(b.rate) - 7}>{percent(b.rate, 0)}</text>}
              {wide > 46 && <text x={x(from)} y={bottom + 17}>{shortDollars(from)}</text>}
            </g>
          })}
          <line x1={left} x2={right} y1={bottom} y2={bottom} className="zero" />
          {landed > 0 && <><line x1={x(untaxed + landed)} x2={x(untaxed + landed)} y1={4} y2={bottom} stroke="var(--ink)" strokeWidth={2} strokeLinecap="round" />
            <text x={x(untaxed + landed) + (x(untaxed + landed) > right - 170 ? -8 : 8)} y={14} textAnchor={x(untaxed + landed) > right - 170 ? 'end' : 'start'} style={{ fill: 'var(--ink)', fontWeight: 600 }}>You, {dollars(untaxed + landed)}</text></>}
          <text x={left} y={height - 6}>Income before the deduction, without long term gains and dividends</text>
        </svg>
      )}</div>
    </div>
  )
}

function Losses({ holdings, accounts, realized }: { holdings: Holding[]; accounts: Account[]; realized: Cents }) {
  const { go } = useNav()
  const subtype = new Map(accounts.map((a) => [a.id, a.subtype]))
  const taxable = holdings.filter((h) => h.assetClass !== 'cash' && !sheltered.test(subtype.get(h.accountId) ?? ''))
  const down = taxable.flatMap((h) => (h.costBasis !== null && h.value < h.costBasis ? [{ ...h, loss: h.value - h.costBasis }] : [])).sort((a, b) => a.loss - b.loss)
  const total = down.reduce((t, h) => t + h.loss, 0), unknown = taxable.filter((h) => h.costBasis === null).length
  return (
    <Panel title="Holdings below what they cost" actions={<Button size="sm" look="quiet" onClick={() => go('investments')}>Open investments</Button>}>
      <div className="stack">
        {down.length ? <table className="table"><tbody>
          {down.slice(0, 6).map((h) => <tr key={h.id}><td>{h.ticker ?? h.name}<div className="small muted">{h.accountName}</div></td><td className="r"><span className="loss">{money(h.loss)}</span></td></tr>)}
          <tr><td><b>Total</b></td><td className="r"><b>{money(total)}</b></td></tr></tbody></table> : <p className="muted">No holding in a taxable account is worth less than it cost.</p>}
        <p className="small muted">A loss counts for tax only once the holding is sold. Losses first cancel gains, {realized > 0 ? `${money(realized)} of them so far, ` : ''}then up to $3,000 of other income a year. The rest carries over to later years. Retirement accounts are left out because their losses do not count.{unknown > 0 && ` ${unknown} ${unknown === 1 ? 'holding has' : 'holdings have'} no cost on file and may be missing here.`}</p>
        <p className="small muted"><b>The wash sale rule.</b> If you buy the same or a nearly identical investment within 30 days before or after selling at a loss, that loss does not count this year. It is added to the cost of the new shares instead. Reinvested dividends and purchases in your IRA count as buying.</p>
      </div>
    </Panel>
  )
}

function Deductions({ tax, items, itemized, medicalSpent, facts }: { tax: TaxEstimate; items: { mortgage: number; state: number; giving: number; medical: number }; itemized: number; medicalSpent: number; facts: TaxFacts }) {
  const { go } = useNav()
  const link = (ids: string[], text: string) => <button type="button" className="an-text-btn" onClick={() => go('transactions', { categoryId: ids.join(','), from: `${facts.year}-01-01`, to: `${facts.year}-12-31` })}>{text}</button>
  const giving = facts.deductibleSpending.filter((d) => !medical.has(d.category.id)), care = facts.deductibleSpending.filter((d) => medical.has(d.category.id))
  const standard = tax.deduction.type === 'standard'
  return (
    <Panel title="Deductions to look at">
      <div className="stack">
        <Facts rows={[
          { label: 'State income tax', value: dollars(items.state), note: 'From the estimate above' },
          { label: 'Mortgage interest', value: dollars(items.mortgage) },
          { label: giving.length ? link(giving.map((d) => d.category.id), 'Giving') : 'Giving', value: dollars(items.giving), note: giving.length && givingFloor(facts.year) ? 'Only the part over 0.5% of income counts. Keep the receipts' : 'Keep the receipts' },
          { label: care.length ? link(care.map((d) => d.category.id), 'Medical costs') : 'Medical costs', value: dollars(items.medical), note: medicalSpent > 0 ? `${dollars(medicalSpent)} spent, only the part over 7.5% of income counts` : undefined },
          { label: <b>Itemized total</b>, value: dollars(itemized) }
        ]} />
        <p className="small muted">{standard ? `The standard deduction is ${dollars(tax.deduction.amount)}, which is ${dollars(tax.deduction.amount - itemized)} more than these add up to, so the estimate uses it.` : `These add up to more than the standard deduction, so the estimate uses them.`} Property tax is not in the list because it is usually paid with the mortgage.</p>
        {facts.studentLoanInterest > 0 && <p className="small muted"><b>Student loan interest.</b> You paid {money(facts.studentLoanInterest)}. Up to $2,500 can come off your income without itemizing, less as income rises. The estimate does not count it.</p>}
        <p className="small muted"><b>Not visible from your accounts.</b> HSA and IRA contributions, moving costs for the military and educator expenses can also lower taxable income.</p>
      </div>
    </Panel>
  )
}
