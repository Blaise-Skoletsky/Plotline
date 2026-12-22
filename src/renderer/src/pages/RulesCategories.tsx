import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { Category, CategoryKind } from '@shared/types'
import { Button, Dialog, ErrorNote, Field } from '@ui'
import { APP_NAME } from '@shared/brand'
import { useApi, useChange } from '../data'
import { CategoryField, useCategories } from './CategoryPicker'
import { count } from './TransactionHelpers'

const emojis = ['🏠', '🔨', '⚡', '💧', '🌐', '📱', '🍏', '🍽️', '☕', '🍷', '🚗', '⛽', '🚲', '✈️', '🏝️', '🛍️', '👕', '🖥️', '📚', '🎮', '🎟️', '🎵', '💇', '💊', '🦷', '💪', '👶', '🎓', '🐶', '🎁', '🎗️', '💵', '📈', '🏦', '🧾', '🌱', '🔁', '🧩']

function CategoryEditor({ category, group, kind, onClose }: { category: Category | null; group: string; kind: CategoryKind; onClose: () => void }) {
  const { list } = useCategories()
  const save = useChange('saveCategory')
  const remove = useChange('deleteCategory')
  const used = useApi('listTransactions', { categoryIds: [category?.id ?? 'none'], limit: 1 })
  const [draft, setDraft] = useState({ name: category?.name ?? '', emoji: category?.emoji ?? '🧩', group, kind })
  const [moveTo, setMoveTo] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }))
  const groups = [...new Set(list.map((c) => c.group))]
  const ready = draft.name.trim() && draft.group.trim() && draft.emoji.trim()

  if (deleting && category) {
    return (
      <Dialog title={`Delete ${category.name}?`} onClose={onClose}>
        <p>{used.data?.total ? `${count(used.data.total, 'transaction')} ${used.data.total === 1 ? 'uses' : 'use'} this category. Choose where ${used.data.total === 1 ? 'it goes' : 'they go'}. Rules that set it will use the new one too.` : 'No transactions use it. Choose which category replaces it in your rules and budgets.'}</p>
        <div className="field"><span className="label">Move to</span><CategoryField label="Move to" value={moveTo} exclude={category.id} onPick={(c) => setMoveTo(c.id)} /></div>
        <ErrorNote error={remove.error} />
        <div className="dialog-foot"><Button onClick={() => setDeleting(false)}>Keep it</Button><Button look="danger" disabled={!moveTo || remove.isPending} onClick={() => { if (moveTo) remove.mutate([{ id: category.id, moveTo }], { onSuccess: onClose }) }}>Delete category</Button></div>
      </Dialog>
    )
  }
  return (
    <Dialog title={category ? 'Edit category' : 'New category'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate([{ ...(category ? { id: category.id } : {}), name: draft.name.trim(), emoji: draft.emoji.trim(), group: draft.group.trim(), kind: draft.kind }], { onSuccess: onClose }) }}>
        <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr', gap: 12 }}>
          <Field label="Emoji"><input className="input" style={{ textAlign: 'center' }} value={draft.emoji} maxLength={8} onChange={(e) => set({ emoji: e.target.value })} /></Field>
          <Field label="Name"><input className="input" autoFocus value={draft.name} placeholder="Climbing" onChange={(e) => set({ name: e.target.value })} /></Field>
        </div>
        <div className="emoji-grid" role="group" aria-label="Pick an emoji">{emojis.map((e) => <button type="button" key={e} aria-label={e} aria-pressed={e === draft.emoji} onClick={() => set({ emoji: e })}>{e}</button>)}</div>
        <div className="form-2">
          <Field label="Group" hint="Type a new name to start a group."><input className="input" list="category-groups" value={draft.group} onChange={(e) => { const match = list.find((c) => c.group === e.target.value); set({ group: e.target.value, ...(match && !category ? { kind: match.kind } : {}) }) }} /></Field>
          <Field label="Counts as" hint={category?.builtin ? `Fixed for the categories ${APP_NAME} came with.` : undefined}><select className="input" value={draft.kind} disabled={category?.builtin} onChange={(e) => set({ kind: e.target.value === 'income' ? 'income' : e.target.value === 'transfer' ? 'transfer' : 'expense' })}><option value="expense">Spending</option><option value="income">Income</option><option value="transfer">Moving money, not counted</option></select></Field>
          <datalist id="category-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        </div>
        <ErrorNote error={save.error} />
        <div className="dialog-foot">
          {category && !category.builtin && <Button look="danger" style={{ marginRight: 'auto' }} onClick={() => setDeleting(true)}>Delete</Button>}
          <Button onClick={onClose}>Cancel</Button><Button type="submit" look="primary" disabled={!ready || save.isPending}>{category ? 'Save changes' : 'Add category'}</Button>
        </div>
      </form>
    </Dialog>
  )
}

export function CategoryGroups() {
  const { list, error } = useCategories()
  const [editing, setEditing] = useState<{ category: Category | null; group: string; kind: CategoryKind } | null>(null)
  const groups = [...Map.groupBy(list, (c) => c.group)]
  return (
    <>
      <ErrorNote error={error} />
      <div className="cats">
        {groups.map(([group, categories]) => (
          <section className="panel" key={group}>
            <header style={{ marginBottom: 4 }}><h2>{group}</h2><Button size="sm" icon look="quiet" aria-label={`Add a category to ${group}`} title="Add a category" onClick={() => setEditing({ category: null, group, kind: categories[0]?.kind ?? 'expense' })}><Plus size={16} /></Button></header>
            {categories.map((c) => <button type="button" className="cat-row" key={c.id} onClick={() => setEditing({ category: c, group, kind: c.kind })}><span className="emoji">{c.emoji}</span><span className="truncate">{c.name}</span></button>)}
          </section>
        ))}
      </div>
      {editing && <CategoryEditor {...editing} onClose={() => setEditing(null)} />}
    </>
  )
}
