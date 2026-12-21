/** Tables, columns and values of a report in the words of an administrator. */
import type { TransferFieldChange } from '@/api/admin'

export type Translate = (key: string) => string

/** In the order the configuration is built: a branch, then what hangs on it. */
export const ENTITIES = [
  'grmu_branch',
  'branch_data_path',
  'grmu_branch_dpd_credential',
  'lumg',
  'lumg_data_path',
  'lumg_eis_code',
  'gas_volume_calc',
  'gas_volume_line',
  'dpd_line',
  'dpd_line_device',
  'virtual_line',
  'virtual_line_member',
  'gas_route',
  'gas_route_member',
  'enterprise',
  'enterprise_device',
  'dpd_device',
  'poll_device',
  'manufacturer',
  'corector_type',
  'branch_config_mapping',
  'grmu_branch_device_mapping',
]

export const FIELDS = [
  'name',
  'short_name',
  'region',
  'active',
  'path',
  'username',
  'password',
  'api_base_url',
  'auth_url',
  'timeout_sec',
  'address',
  'c_time',
  'type_id',
  'line',
  'meter',
  'include_in_report',
  'include_in_trends',
  'is_high_pressure',
  'pressure_unit',
  'dp_unit',
  'description',
  'number',
  'enterprise_name',
  'enabled',
  'lumg_id',
  'gas_volume_calc_id',
  'line_id',
  'dpd_line_id',
  'route_id',
  'device_id',
  'ser_num',
  'ch_num',
  'corector_type_id',
  'installed_from',
  'removed_at',
  'sort_order',
  'is_reference',
  'poll_cron',
  'channel',
  'is_modem',
  'phone',
  'init_str',
  'dial_prefix',
  'tcp_host',
  'tcp_port',
  'protocol_id',
  'device_address',
  'answer_timeout_sec',
  'pause_between_ms',
  'repeat_count',
  'preamble_count',
  'priority',
  'note',
  'modem_connect_timeout_sec',
  'modem_repeat_call_count',
  'modem_pause_after_connect_ms',
  'is_adapter',
  'adapter_line',
  'adapter_speed',
  'adapter_level_in',
  'adapter_level_out',
  'adapter_is_frequency',
  'adapter_is_radio',
  'auto_poll',
  'device_password',
  'write_password',
  'grmu_branch_name',
  'counterpart',
  'sector',
  'status',
  'status_changed_at',
  'device_type',
  'manufacturer',
]

/** Never shown, even if a server sent them. */
const SECRETS = new Set(['password', 'device_password', 'write_password'])
export const isSecret = (change: TransferFieldChange) => change.secret || SECRETS.has(change.field)

const known = (t: Translate, key: string, fallback: string) => {
  const text = t(key)
  return text === key ? t(fallback) : text
}

export const entityName = (t: Translate, entity: string) =>
  known(t, `btMany_${entity}`, 'btMany_other')

/** A column added on the server later is called «other setting», not by its name. */
export const fieldName = (t: Translate, entity: string, field: string) => {
  // A route goes by its number; beside it «name» alone would mislead.
  if (entity === 'gas_route' && field === 'name') return t('btField_route_name')
  return known(t, `btField_${field}`, 'btField_other')
}

export const matchedBy = (t: Translate, how: string) => known(t, `btHow_${how}`, 'btHow_other')

export const reasonName = (t: Translate, reason: string) =>
  known(t, `btReason_${reason}`, 'btReason_other')

const STAMP = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/

/** '2026-12-16T14:20:05' → '16.12.2026 14:20'. The server's own wall clock. */
export function stamp(value: string): string {
  const m = STAMP.exec(value)
  return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : value
}

/** The same for the times inside a sentence of the server. */
export const withStamps = (text: string) =>
  text.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?/g, stamp)

/** Model names by id: the report gives only the id of a corrector's model. */
export type ModelNames = ReadonlyMap<number, string> | null

export function valueText(
  t: Translate,
  field: string,
  value: unknown,
  models: ModelNames = null,
): string {
  if (value === null || value === undefined || value === '')
    return field === 'removed_at' ? t('btStillFitted') : '—'
  if (typeof value === 'boolean') return t(value ? 'btYes' : 'btNo')
  if (field === 'corector_type_id' && typeof value === 'number')
    return models?.get(value) ?? t('btUnknownModel')
  if (field === 'c_time' && typeof value === 'number') return `${String(value).padStart(2, '0')}:00`
  if (field === 'channel') return value === 'tcp' ? 'TCP' : value === 'com' ? 'COM' : String(value)
  if (Array.isArray(value)) return value.map(String).join(', ')
  return stamp(String(value))
}
