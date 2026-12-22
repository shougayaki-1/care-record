import { describe, expect, it } from 'vitest'
import { formatCanonicalPayrollCsvPreview } from '../payroll-export/csvTemplatePreview'
import { comparePayrollReceivingEvidence } from './comparePayrollReceivingEvidence'

const binding = {
  product: { productRef: 'fixture-product', productVersion: 'pv1',
    connectorRef: 'fixture-connector', connectorVersion: 'cv1', mappingVersion: 'mv1' },
  scope: { workspaceRef: 'fixture-workspace', employerRef: 'fixture-employer',
    periodRef: 'fixture-period', selectionRef: 'fixture-selection' },
  snapshot: { ref: 'fixture-snapshot', version: 's1' },
  artifact: { ref: 'fixture-artifact', version: 'a1' },
  destination: { ref: 'fixture-destination', version: 'd1' },
}
const access = { access: 'allowed', actorRef: 'fixture-actor', binding, stateEpoch: 'operation-epoch-4', grantVersion: 'grant-2' } as const
const rows = [
  { id: 'fixture-row-1', workedSeconds: 7200, grossYen: 3501 },
  { id: 'fixture-row-2', workedSeconds: 0, grossYen: 0 },
] as const
const output = { source: 'canonical-output', binding, coverage: 'complete', units: 'seconds-and-gross-yen', rows }
const receiving = { ...output, source: 'receiver-observation', rows: structuredClone(rows) }
const attempt = { accessBefore: access, accessAfter: access, output, receiver: receiving }
const held = (reason: string) => ({ status: 'held', reason })

describe('external payroll receiver read-only comparison', () => {
  it('checks exact IDs, scope, version, 7200 seconds and yen without returning raw values', () => {
    const observed = structuredClone({ ...receiving, rows: [...rows].reverse() })
    expect(comparePayrollReceivingEvidence({ ...attempt, receiver: observed }))
      .toEqual({ status: 'comparison-only', result: 'matches' })
    expect(observed.rows).toEqual([...rows].reverse())
  })

  it('compares the receiver to the existing #305 canonical whole-second/yen output layout', () => {
    const template = { schemaVersion: 1, templateId: 'fixture-template', revision: 't1',
      format: 'csv', encoding: 'utf-8',
      columns: [{ heading: 'Record ID', source: 'record_id' },
        { heading: 'Worked seconds', source: 'worked_time', unit: 'seconds', decimalPlaces: 0 },
        { heading: 'Gross yen', source: 'gross_yen' }],
    }
    const cases = rows.map(original => formatCanonicalPayrollCsvPreview(template, original))
    expect(cases.map(value => value.status === 'preview_only' ? value.cells : [])).toEqual([
      ['fixture-row-1', '7200', '3501'], ['fixture-row-2', '0', '0'],
    ])
    const reconstructed = cases.flatMap(value => value.status === 'preview_only' ? [{
      id: value.cells[0], workedSeconds: Number(value.cells[1]), grossYen: Number(value.cells[2]),
    }] : [])
    expect(comparePayrollReceivingEvidence({ ...attempt, receiver: { ...receiving, rows: reconstructed } }))
      .toEqual({ status: 'comparison-only', result: 'matches' })
  })

  it.each([
    null, { ...access, access: 'denied' }, { ...access, grantVersion: 'grant-next' },
    { ...access, stateEpoch: 'after-stop-and-resume' }, { ...access, actorRef: 'another-actor' },
  ])('holds when the later scope or epoch is no longer the same: %j', accessAfter => {
    const opened = { count: 0 }
    const result = comparePayrollReceivingEvidence({
      ...attempt, accessAfter,
      get output() { opened.count++; return output },
      get receiver() { opened.count++; return receiving },
    })
    expect(result).toEqual(held('unavailable'))
    expect(opened.count).toBe(0)
  })

  it('does not inspect the receiver if initial authority evidence is absent', () => {
    const read = { count: 0 }
    expect(comparePayrollReceivingEvidence({
      ...attempt, accessBefore: null,
      get receiver() { read.count++; return receiving },
    })).toEqual(held('unavailable'))
    expect(read.count).toBe(0)
  })

  it.each([
    { ...binding, scope: { ...binding.scope, periodRef: 'another-period' } },
    { ...binding, scope: { ...binding.scope, selectionRef: 'another-selection' } },
    { ...binding, product: { ...binding.product, mappingVersion: 'another-layout' } },
    { ...binding, snapshot: { ...binding.snapshot, version: 'older' } },
    { ...binding, artifact: { ...binding.artifact, version: 'earlier-file' } },
    { ...binding, destination: { ...binding.destination, ref: 'another-receiver' } },
  ])('holds separate periods, scope, layout, result, file revision and destinations: %j', observedBinding => {
    expect(comparePayrollReceivingEvidence({ ...attempt, receiver: { ...receiving, binding: observedBinding } }))
      .toEqual(held('different-target'))
    expect(comparePayrollReceivingEvidence({ ...attempt, accessAfter: { ...access, binding: observedBinding } }))
      .toEqual(held('unavailable'))
  })

  it.each([
    null, { ...receiving, coverage: 'unknown' }, { ...receiving, coverage: 'partial' },
    { ...receiving, rows: [] }, { ...receiving, units: 'hours-and-yen' },
    { ...receiving, rows: [{ ...rows[0], workedSeconds: 7200.5 }] },
    { ...receiving, rows: [{ ...rows[0], grossYen: 3501.1 }] },
    { ...receiving, rows: [{ ...rows[0], grossYen: Number.MAX_SAFE_INTEGER + 1 }] },
    { ...receiving, rows: [{ ...rows[0], grossYen: '3501' }] },
    { ...receiving, rows: [{ ...rows[0], additionalField: true }] },
    { ...receiving, rows: [{ id: rows[0].id, overtimeSeconds: 7200, grossYen: rows[0].grossYen }] },
  ])('holds missing, unstable, unsupported unit, malformed or inexact observations: %j', receiver => {
    expect(comparePayrollReceivingEvidence({ ...attempt, receiver })).toEqual(held('unverified-coverage'))
  })

  it.each([
    { receivedRows: [rows[0]] }, { receivedRows: [rows[0], rows[0]] },
    { receivedRows: [rows[0], { ...rows[1], id: 'different-id' }] },
  ])('rejects lost, repeated or misidentified rows regardless of aggregate: %j', ({ receivedRows }) => {
    expect(comparePayrollReceivingEvidence({ ...attempt, receiver: { ...receiving, rows: structuredClone(receivedRows) } }))
      .toEqual(held('different-fields'))
  })

  it('holds the same batch and a wrong source tag before either row list opens', () => {
    const gets = { rows: 0 }
    const original = { ...output, get rows() { gets.rows++; return rows } }
    const taggedOutput = { ...receiving, source: 'canonical-output', get rows() { gets.rows++; return rows } }
    expect(comparePayrollReceivingEvidence({ ...attempt, output: original, receiver: original }))
      .toEqual(held('evidence-not-independent'))
    expect(comparePayrollReceivingEvidence({ ...attempt, receiver: taggedOutput }))
      .toEqual(held('evidence-not-independent'))
    expect(comparePayrollReceivingEvidence({ ...attempt, output: receiving, receiver: output }))
      .toEqual(held('evidence-not-independent'))
    expect(gets.rows).toBe(0)
  })

  it('holds a shared raw row array or a shared raw row, even when field values would match', () => {
    const gets = { rowValues: 0 }
    const common = {
      ...rows[0],
      get workedSeconds() { gets.rowValues++; return rows[0].workedSeconds },
    }
    const outbound = [common, { ...rows[1] }]
    const outboundBatch = { ...output, rows: outbound }
    for (const inbound of [outbound, [{ ...rows[1] }, common]]) {
      expect(comparePayrollReceivingEvidence({
        ...attempt, output: outboundBatch, receiver: { ...receiving, rows: inbound },
      })).toEqual(held('evidence-not-independent'))
    }
    expect(gets.rowValues).toBe(0)
  })

  it('holds noncanonical ID formats instead of normalizing to a different receiver ID', () => {
    for (const id of ['架空記録', 'a'.repeat(129)]) {
      const original = [{ ...rows[0], id }]
      expect(comparePayrollReceivingEvidence({
        ...attempt, output: { ...output, rows: original },
        receiver: { ...receiving, rows: structuredClone(original) },
      })).toEqual(held('unverified-coverage'))
    }
  })

  it('compares batch pins before inspecting rows from a different target', () => {
    const touched = { count: 0 }
    const wrongSource = {
      ...receiving, binding: { ...binding, scope: { ...binding.scope, employerRef: 'other' } },
      get rows() { touched.count++; return rows },
    }
    expect(comparePayrollReceivingEvidence({ ...attempt, receiver: wrongSource })).toEqual(held('different-target'))
    expect(touched.count).toBe(0)
  })

  it('rejects time and amount drift without emitting the rows or the differences', () => {
    for (const changed of [{ ...rows[0], workedSeconds: 7199 }, { ...rows[0], grossYen: 3500 }]) {
      expect(comparePayrollReceivingEvidence({ ...attempt, receiver: { ...receiving, rows: [changed, { ...rows[1] }] } }))
        .toEqual(held('different-values'))
    }
  })
})
