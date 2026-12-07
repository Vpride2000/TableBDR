import assert from 'node:assert/strict'
import test from 'node:test'
import { canAccessEquipmentDepartment, canAccessEquipmentHistory, validateEquipmentImportAccess } from '../src/importSubstitution/equipmentAccess.js'

test('equipment window limits branch users by department and leaves ADM unrestricted', () => {
  assert.equal(canAccessEquipmentDepartment('ОГГФ', 'Филиал ОГГФ'), true)
  assert.equal(canAccessEquipmentDepartment('ОГГФ', 'СГГФ'), false)
  assert.equal(canAccessEquipmentDepartment('ВГГФ', 'Филиал Вггф'), true)
  assert.equal(canAccessEquipmentDepartment('ВГГФ', 'СГГФ'), false)
  assert.equal(canAccessEquipmentDepartment('ВГГФ', null), false)
  assert.equal(canAccessEquipmentDepartment('ADM', null), true)
  assert.equal(canAccessEquipmentDepartment(undefined, 'СГГФ'), true)
})

test('import rejects other departments and updates to another branch before saving', () => {
  const existing = [
    { GN_import_substitution_id: 1, 'Подразделение': 'ВГГФ' },
    { GN_import_substitution_id: 2, 'Подразделение': 'СГГФ' },
  ]
  assert.equal(validateEquipmentImportAccess('ВГГФ', [{ '№': 1, 'Подразделение': 'ВГГФ' }], existing), null)
  assert.match(validateEquipmentImportAccess('ВГГФ', [{ '№': 2, 'Подразделение': 'ВГГФ' }], existing) ?? '', /Строка 2/)
  assert.match(validateEquipmentImportAccess('ВГГФ', [{ 'Подразделение': 'СГГФ' }], existing) ?? '', /Строка 2/)
  assert.match(validateEquipmentImportAccess('ВГГФ', [{ 'Подразделение': '' }], existing) ?? '', /Строка 2/)
  assert.equal(validateEquipmentImportAccess('ADM', [{ '№': 2, 'Подразделение': 'СГГФ' }], existing), null)
})

test('branch history excludes other departments and entries with unknown ownership', () => {
  const rows = [
    { GN_import_substitution_id: 1, 'Подразделение': 'ВГГФ' },
    { GN_import_substitution_id: 2, 'Подразделение': 'СГГФ' },
  ]
  assert.equal(canAccessEquipmentHistory('ВГГФ', [{ type: 'create', rowId: 1 }], rows), true)
  assert.equal(canAccessEquipmentHistory('ВГГФ', [{ type: 'create', rowId: 2 }], rows), false)
  assert.equal(canAccessEquipmentHistory('ВГГФ', [{ type: 'update', rowId: 1, before: { 'Подразделение': 'СГГФ' } }], rows), false)
  assert.equal(canAccessEquipmentHistory('ВГГФ', [{ type: 'delete', rowId: 3 }], rows), false)
  assert.equal(canAccessEquipmentHistory('ВГГФ', [{ type: 'delete', rowId: 3, before: { 'Подразделение': 'ВГГФ' } }], rows), true)
  assert.equal(canAccessEquipmentHistory('ВГГФ', [
    { type: 'create', rowId: 1 },
    { type: 'create', rowId: 2 },
  ], rows), false)
  assert.equal(canAccessEquipmentHistory('ADM', [{ type: 'delete', rowId: 3 }], rows), true)
})
