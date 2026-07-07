'use client';

// Units of Measure — list view of types with nested units.
// Each type shows its base unit + conversion units, collapsible.
// Inline edit per unit; add new unit via modal.

import { useEffect, useState, useCallback } from 'react';
import {
  Scale, Plus, Pencil, Trash2, X, Check, RefreshCw, ChevronDown, ChevronRight, Star,
} from 'lucide-react';

interface UomUnit {
  id: number;
  uom_type_id: number;
  name: string;
  plural_name: string | null;
  abbreviation: string | null;
  plural_abbreviation: string | null;
  conversion_rate: number;
  is_base: boolean;
  sort_order: number;
  is_active: boolean;
}

interface UomType {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
  sort_order: number;
  units: UomUnit[];
}

interface UnitFormState {
  id?: number;
  name: string;
  plural_name: string;
  abbreviation: string;
  plural_abbreviation: string;
  conversion_rate: string;
  is_base: boolean;
  sort_order: string;
  is_active: boolean;
}

const EMPTY_UNIT: UnitFormState = {
  name: '',
  plural_name: '',
  abbreviation: '',
  plural_abbreviation: '',
  conversion_rate: '1',
  is_base: false,
  sort_order: '999',
  is_active: true,
};

export default function UomTypesPage() {
  const [types, setTypes] = useState<UomType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  // New type modal
  const [showNewType, setShowNewType] = useState(false);
  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeDescription, setNewTypeDescription] = useState('');
  const [newTypeBaseUnit, setNewTypeBaseUnit] = useState('');

  // Unit add/edit modal
  const [unitModal, setUnitModal] = useState<{ typeId: number; typeName: string; unit: UnitFormState } | null>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/erp/uom-types');
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) setError('You need to sign in.');
        else if (res.status === 403) setError('Inventory module is not enabled for your tenant.');
        else setError(data.error || 'Failed to load UOM types');
        setTypes([]);
      } else {
        const data = await res.json();
        setTypes(data.uom_types ?? []);
      }
    } catch {
      setError('Network error loading UOM types');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  function toggleExpanded(id: number) {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  }

  async function handleCreateType(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await fetch('/api/erp/uom-types', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newTypeName.trim(),
          description: newTypeDescription.trim() || null,
          base_unit_name: newTypeBaseUnit.trim(),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Create failed');
      }
      setSuccess(`Created ${newTypeName}`);
      setShowNewType(false);
      setNewTypeName('');
      setNewTypeDescription('');
      setNewTypeBaseUnit('');
      fetchAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Create failed');
    }
  }

  function openNewUnit(typeId: number, typeName: string) {
    setUnitModal({ typeId, typeName, unit: { ...EMPTY_UNIT } });
  }

  function openEditUnit(typeId: number, typeName: string, unit: UomUnit) {
    setUnitModal({
      typeId,
      typeName,
      unit: {
        id: unit.id,
        name: unit.name,
        plural_name: unit.plural_name ?? '',
        abbreviation: unit.abbreviation ?? '',
        plural_abbreviation: unit.plural_abbreviation ?? '',
        conversion_rate: String(unit.conversion_rate),
        is_base: unit.is_base,
        sort_order: String(unit.sort_order),
        is_active: unit.is_active,
      },
    });
  }

  async function handleSaveUnit(e: React.FormEvent) {
    e.preventDefault();
    if (!unitModal) return;
    setError('');
    try {
      const { typeId, unit } = unitModal;
      const payload = {
        ...(unit.id ? { id: unit.id } : {}),
        name: unit.name.trim(),
        plural_name: unit.plural_name.trim() || null,
        abbreviation: unit.abbreviation.trim() || null,
        plural_abbreviation: unit.plural_abbreviation.trim() || null,
        conversion_rate: Number(unit.conversion_rate),
        is_base: unit.is_base,
        sort_order: parseInt(unit.sort_order, 10) || 999,
        is_active: unit.is_active,
      };
      const res = await fetch(`/api/erp/uom-types/${typeId}/units`, {
        method: unit.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Save failed');
      }
      setSuccess(`${unit.id ? 'Updated' : 'Created'} ${unit.name}`);
      setUnitModal(null);
      fetchAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
  }

  async function handleDeleteUnit(typeId: number, unit: UomUnit) {
    if (unit.is_base) return;
    if (!confirm(`Delete "${unit.name}"? This cannot be undone.`)) return;
    setError('');
    try {
      const res = await fetch(`/api/erp/uom-types/${typeId}/units`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: unit.id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Delete failed');
      }
      setSuccess(`Deleted ${unit.name}`);
      fetchAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-3">
            <div className="w-10 h-10 bg-teal-100 rounded-xl flex items-center justify-center">
              <Scale className="w-5 h-5 text-teal-600" />
            </div>
            Units of Measure
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            UOM types and their conversion units. Every item references a type; all conversions roll up to the base unit.
          </p>
        </div>
        <button
          onClick={() => setShowNewType(true)}
          className="px-4 py-2.5 text-sm text-white bg-teal-600 rounded-xl hover:bg-teal-700 flex items-center gap-2 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" /> New type
        </button>
      </div>

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {error}
          <button onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}
      {success && (
        <div className="text-sm text-green-600 bg-green-50 border border-green-200 rounded-xl px-4 py-3 flex items-center justify-between">
          {success}
          <button onClick={() => setSuccess('')} className="ml-2"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* Types list */}
      {loading ? (
        <div className="p-16 text-center text-gray-400 flex flex-col items-center gap-3">
          <RefreshCw className="w-6 h-6 animate-spin" />
          <span className="text-sm">Loading UOM types…</span>
        </div>
      ) : types.length === 0 ? (
        <div className="p-16 text-center text-gray-400 bg-white border border-gray-200 rounded-2xl">
          <Scale className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No UOM types yet</p>
          <p className="text-sm mt-1">Click "New type" to create the first one.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {types.map((type) => {
            const isExpanded = expanded.has(type.id);
            const baseUnit = type.units.find((u) => u.is_base);
            return (
              <div key={type.id} className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
                <div
                  className="px-5 py-3 flex items-center gap-3 cursor-pointer hover:bg-gray-50/50"
                  onClick={() => toggleExpanded(type.id)}
                >
                  {isExpanded ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronRight className="w-4 h-4 text-gray-400" />}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-gray-900">{type.name}</div>
                    {type.description && <div className="text-xs text-gray-500 mt-0.5">{type.description}</div>}
                  </div>
                  <div className="text-xs text-gray-500">
                    {type.units.length} unit{type.units.length !== 1 ? 's' : ''}
                    {baseUnit && <span className="ml-2 text-gray-400">(base: {baseUnit.name})</span>}
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); openNewUnit(type.id, type.name); }}
                    className="ml-2 px-2 py-1 text-xs text-teal-700 bg-teal-50 rounded-lg hover:bg-teal-100 flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add unit
                  </button>
                </div>
                {isExpanded && (
                  <div className="border-t border-gray-100 overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead className="bg-gray-50/50 text-xs uppercase text-gray-500 tracking-wide">
                        <tr>
                          <th className="px-4 py-2 text-left font-semibold w-6"></th>
                          <th className="px-4 py-2 text-left font-semibold">Name</th>
                          <th className="px-4 py-2 text-left font-semibold">Plural</th>
                          <th className="px-4 py-2 text-left font-semibold">Abbr</th>
                          <th className="px-4 py-2 text-right font-semibold">Conversion rate</th>
                          <th className="px-4 py-2 text-right"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {type.units.map((unit) => (
                          <tr key={unit.id} className={!unit.is_active ? 'opacity-50' : ''}>
                            <td className="px-4 py-2">
                              {unit.is_base && <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />}
                            </td>
                            <td className="px-4 py-2 text-gray-900">{unit.name}</td>
                            <td className="px-4 py-2 text-gray-500">{unit.plural_name ?? '—'}</td>
                            <td className="px-4 py-2 text-gray-500 font-mono text-xs">{unit.abbreviation ?? '—'}</td>
                            <td className="px-4 py-2 text-right font-mono text-xs">{Number(unit.conversion_rate)}</td>
                            <td className="px-4 py-2 text-right">
                              <button
                                onClick={() => openEditUnit(type.id, type.name, unit)}
                                className="p-1 text-gray-400 hover:text-teal-600 hover:bg-teal-50 rounded"
                                title="Edit"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {!unit.is_base && (
                                <button
                                  onClick={() => handleDeleteUnit(type.id, unit)}
                                  className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded ml-1"
                                  title="Delete"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* New type modal */}
      {showNewType && (
        <Modal title="New UOM type" onClose={() => setShowNewType(false)}>
          <form onSubmit={handleCreateType} className="space-y-4">
            <Field label="Type name" required>
              <input
                type="text" value={newTypeName}
                onChange={(e) => setNewTypeName(e.target.value)}
                required
                placeholder="e.g. Pallets, Linear feet"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
              />
            </Field>
            <Field label="Description">
              <input
                type="text" value={newTypeDescription}
                onChange={(e) => setNewTypeDescription(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
              />
            </Field>
            <Field label="Base unit name" required>
              <input
                type="text" value={newTypeBaseUnit}
                onChange={(e) => setNewTypeBaseUnit(e.target.value)}
                required
                placeholder="e.g. Pallet, Foot"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
              />
              <p className="text-xs text-gray-400 mt-1">
                Conversion rate of 1. You can add more units after creating the type.
              </p>
            </Field>
            <div className="flex gap-3 justify-end">
              <button type="button" onClick={() => setShowNewType(false)}
                className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
                Cancel
              </button>
              <button type="submit"
                className="px-4 py-2 text-sm text-white bg-teal-600 rounded-xl hover:bg-teal-700 flex items-center gap-2">
                <Check className="w-4 h-4" /> Create type
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Unit add/edit modal */}
      {unitModal && (
        <Modal
          title={`${unitModal.unit.id ? 'Edit' : 'Add'} unit — ${unitModal.typeName}`}
          onClose={() => setUnitModal(null)}
        >
          <form onSubmit={handleSaveUnit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Name" required>
                <input
                  type="text" value={unitModal.unit.name}
                  onChange={(e) => setUnitModal({ ...unitModal, unit: { ...unitModal.unit, name: e.target.value } })}
                  required
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
                />
              </Field>
              <Field label="Plural name">
                <input
                  type="text" value={unitModal.unit.plural_name}
                  onChange={(e) => setUnitModal({ ...unitModal, unit: { ...unitModal.unit, plural_name: e.target.value } })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Abbreviation">
                <input
                  type="text" value={unitModal.unit.abbreviation}
                  onChange={(e) => setUnitModal({ ...unitModal, unit: { ...unitModal.unit, abbreviation: e.target.value } })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
                />
              </Field>
              <Field label="Plural abbreviation">
                <input
                  type="text" value={unitModal.unit.plural_abbreviation}
                  onChange={(e) => setUnitModal({ ...unitModal, unit: { ...unitModal.unit, plural_abbreviation: e.target.value } })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Conversion rate" required>
                <input
                  type="number" step="0.000001" value={unitModal.unit.conversion_rate}
                  onChange={(e) => setUnitModal({ ...unitModal, unit: { ...unitModal.unit, conversion_rate: e.target.value } })}
                  required
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
                />
                <p className="text-xs text-gray-400 mt-1">How many base units does 1 of this equal?</p>
              </Field>
              <Field label="Sort order">
                <input
                  type="number" value={unitModal.unit.sort_order}
                  onChange={(e) => setUnitModal({ ...unitModal, unit: { ...unitModal.unit, sort_order: e.target.value } })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-teal-500/20 focus:border-teal-400"
                />
              </Field>
            </div>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={unitModal.unit.is_base}
                  onChange={(e) => setUnitModal({ ...unitModal, unit: { ...unitModal.unit, is_base: e.target.checked, ...(e.target.checked ? { conversion_rate: '1' } : {}) } })}
                  className="rounded border-gray-300 text-teal-600 focus:ring-teal-500" />
                <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                Base unit (conversion = 1; promoting unsets the current base)
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={unitModal.unit.is_active}
                  onChange={(e) => setUnitModal({ ...unitModal, unit: { ...unitModal.unit, is_active: e.target.checked } })}
                  className="rounded border-gray-300 text-teal-600 focus:ring-teal-500" />
                Active
              </label>
            </div>
            <div className="flex gap-3 justify-end">
              <button type="button" onClick={() => setUnitModal(null)}
                className="px-4 py-2 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200">
                Cancel
              </button>
              <button type="submit"
                className="px-4 py-2 text-sm text-white bg-teal-600 rounded-xl hover:bg-teal-700 flex items-center gap-2">
                <Check className="w-4 h-4" /> {unitModal.unit.id ? 'Save changes' : 'Add unit'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-gray-900">{title}</h3>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-4">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wide">
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}
