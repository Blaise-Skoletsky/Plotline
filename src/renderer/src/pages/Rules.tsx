import { useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react'
import type { Rule } from '@shared/types'
import { Button, Dialog, Empty, ErrorNote, Page, Panel, Segmented } from '@ui'
import { useApi, useChange } from '../data'
import { useCategories } from './CategoryPicker'
import { CategoryGroups } from './RulesCategories'
import { RuleEditor, RuleSentence } from './RulesEditor'
import { count } from './TransactionHelpers'
import './Rules.css'

function RuleList({ rules, onEdit }: { rules: Rule[]; onEdit: (rule: Rule) => void }) {
  const { byId } = useCategories()
  const accounts = useApi('listAccounts').data ?? []
  const reorder = useChange('reorderRules')
  const remove = useChange('deleteRule')
  const [dragged, setDragged] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Rule | null>(null)
  const move = (id: string, to: number) => {
    const ids = rules.map((r) => r.id).filter((x) => x !== id)
    ids.splice(to, 0, id)
    reorder.mutate([ids])
  }
  return (
    <>
      <ErrorNote error={reorder.error} />
      <Panel flush>
        {rules.map((r, i) => (
          <div key={r.id} className={`rule ${over === r.id && dragged !== r.id ? 'over' : ''} ${dragged === r.id ? 'dragging' : ''}`}
            onDragOver={(e) => { if (dragged) { e.preventDefault(); setOver(r.id) } }}
            onDrop={(e) => { e.preventDefault(); if (dragged && dragged !== r.id) { const from = rules.findIndex((x) => x.id === dragged); move(dragged, from < i ? i - 1 : i) } }}>
            <span className="grip" draggable title="Drag to reorder" onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.id); setDragged(r.id) }} onDragEnd={() => { setDragged(null); setOver(null) }}><GripVertical size={16} /></span>
            <button type="button" className="say" onClick={() => onEdit(r)}><RuleSentence rule={r} categories={byId} accounts={accounts} /></button>
            <span className="row" style={{ gap: 2 }}>
              <Button size="sm" icon look="quiet" aria-label="Move up" disabled={i === 0 || reorder.isPending} onClick={() => move(r.id, i - 1)}><ArrowUp size={15} /></Button>
              <Button size="sm" icon look="quiet" aria-label="Move down" disabled={i === rules.length - 1 || reorder.isPending} onClick={() => move(r.id, i + 1)}><ArrowDown size={15} /></Button>
              <Button size="sm" icon look="quiet" aria-label="Delete rule" onClick={() => { remove.reset(); setDeleting(r) }}><Trash2 size={15} /></Button>
            </span>
          </div>
        ))}
      </Panel>
      {deleting && (
        <Dialog title="Delete this rule?" onClose={() => setDeleting(null)}>
          <p><RuleSentence rule={deleting} categories={byId} accounts={accounts} /></p>
          <p className="muted">Transactions it changed go back to what the bank sent, or to the next rule that fits.</p>
          <ErrorNote error={remove.error} />
          <div className="dialog-foot"><Button onClick={() => setDeleting(null)}>Keep it</Button><Button look="danger" disabled={remove.isPending} onClick={() => remove.mutate([deleting.id], { onSuccess: () => setDeleting(null) })}>Delete rule</Button></div>
        </Dialog>
      )}
    </>
  )
}

export function Rules() {
  const rules = useApi('listRules')
  const { ready } = useCategories()
  const [tab, setTab] = useState<'rules' | 'categories'>('rules')
  const [editing, setEditing] = useState<Rule | 'new' | null>(null)
  const [changed, setChanged] = useState<number | null>(null)
  const open = (rule: Rule | 'new') => { setChanged(null); setEditing(rule) }
  return (
    <Page title="Categories and rules" actions={<Segmented label="Show" value={tab} options={[{ value: 'rules', label: 'Rules' }, { value: 'categories', label: 'Categories' }]} onChange={setTab} />}>
      <ErrorNote error={rules.error} />
      {ready && rules.data && (tab === 'categories' ? <CategoryGroups /> : (
        <>
          <div className="row spread wrap"><p className="muted" style={{ maxWidth: '66ch' }}>Rules sort transactions as they come in. They run from the top, so when two rules set the same thing, the higher one wins.</p><Button look="primary" onClick={() => open('new')}><Plus size={16} />New rule</Button></div>
          {changed !== null && <div className="notice good" role="status">Rule saved. It changed {count(changed, 'past transaction')}.</div>}
          {rules.data.length ? <RuleList rules={rules.data} onEdit={open} /> : <Panel><Empty title="No rules yet" action={<Button onClick={() => open('new')}>Make a rule</Button>}>A rule can set the category, rename a merchant, add a tag or leave something out of reports. You can also make one from any transaction after you change its category.</Empty></Panel>}
        </>
      ))}
      {editing && <RuleEditor rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={setChanged} />}
    </Page>
  )
}
