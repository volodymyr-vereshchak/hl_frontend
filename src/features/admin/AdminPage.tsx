import { Box, NavLink, Paper, ScrollArea, Text, Alert } from '@mantine/core'
import { useLocalStorage } from '@mantine/hooks'
import {
  IconUsers,
  IconBuildingCommunity,
  IconFolder,
  IconFolders,
  IconRefresh,
  IconKey,
  IconRipple,
  IconCpu,
  IconCircles,
  IconRoute,
  IconApi,
  IconBuildingFactory2,
  IconDeviceDesktop,
  IconListDetails,
  IconAlertTriangle,
  IconCategory,
  IconPackageExport,
  IconAntennaBars5,
  IconDeviceLaptop,
  IconCloudDownload,
} from '@tabler/icons-react'
import { useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { systemUpdateApi } from '@/api/systemUpdate'
import { useSearchParams } from 'react-router-dom'
import { EDIT_ENTERPRISE_PARAM, useAdminNavigation } from './adminNavigation'
import { useUser } from '@/features/auth/UserContext'
import {
  BranchesTab,
  LumgsTab,
  LinesConfigTab,
  CalcsTab,
  CalcTypesTab,
  DeviceMappingsTab,
  CorrectorTypesTab,
} from './tabs/SimpleTabs'
import { EventTypesTab } from './tabs/EventTypesTab'
import { UpdateTab } from './tabs/UpdateTab'
import { DataPathsTab } from './tabs/DataPathsTab'
import { DpdCredentialsTab } from './tabs/DpdCredentialsTab'
import { RingsTab } from './tabs/RingsTab'
import { DpdLinesTab } from './tabs/DpdLinesTab'
import { RoutesTab } from './tabs/RoutesTab'
import { EnterprisesTab } from './tabs/EnterprisesTab'
import { UsersTab } from './tabs/UsersTab'
import { BranchTransferTab } from './tabs/BranchTransferTab'
import { PollAgentsTab } from './tabs/PollAgentsTab'
import { PollDevicesTab } from './tabs/PollDevicesTab'
import { SystemUpdateTab } from './tabs/SystemUpdateTab'

interface TabDef {
  id: string
  label: string
  icon: React.ReactNode
  element: React.ReactNode
}

interface GroupDef {
  label: string
  tabs: TabDef[]
}

const GROUPS: GroupDef[] = [
  {
    label: 'Система',
    tabs: [{ id: 'users', label: 'Користувачі', icon: <IconUsers size={16} />, element: <UsersTab /> }],
  },
  {
    label: 'Мережа',
    tabs: [
      { id: 'branches', label: 'Філії', icon: <IconBuildingCommunity size={16} />, element: <BranchesTab /> },
      { id: 'lumgs', label: 'ЛУМГ', icon: <IconFolder size={16} />, element: <LumgsTab /> },
      { id: 'paths', label: 'Шляхи до даних', icon: <IconFolders size={16} />, element: <DataPathsTab /> },
      { id: 'dpd-cred', label: 'Доступ ДПД', icon: <IconKey size={16} />, element: <DpdCredentialsTab /> },
      { id: 'update', label: 'Оновлення даних', icon: <IconRefresh size={16} />, element: <UpdateTab /> },
      {
        id: 'transfer',
        label: 'Перенесення філії',
        icon: <IconPackageExport size={16} />,
        element: <BranchTransferTab />,
      },
    ],
  },
  {
    label: 'Лінії',
    tabs: [
      { id: 'lines', label: 'Лінії', icon: <IconRipple size={16} />, element: <LinesConfigTab /> },
      { id: 'calcs', label: 'Обчислювачі', icon: <IconCpu size={16} />, element: <CalcsTab /> },
      { id: 'virtual', label: 'Кільця', icon: <IconCircles size={16} />, element: <RingsTab /> },
      { id: 'dpd-lines', label: 'Лінії ДПД', icon: <IconApi size={16} />, element: <DpdLinesTab /> },
      { id: 'routes', label: 'Маршрути', icon: <IconRoute size={16} />, element: <RoutesTab /> },
    ],
  },
  {
    // Nothing polls anything yet: these two screens configure a feature whose
    // agent does not exist. They are here because setting the fleet up is
    // useful on its own — the connection settings stop living only inside
    // ask2cfg.xml — and because a screen nobody can open is a screen nobody
    // reviews. See docs/plans/gsm-polling.md.
    label: 'Опитування',
    tabs: [
      {
        id: 'poll-devices',
        label: 'Монітор GSM',
        icon: <IconAntennaBars5 size={16} />,
        element: <PollDevicesTab />,
      },
      {
        id: 'poll-agents',
        label: 'Агенти',
        icon: <IconDeviceLaptop size={16} />,
        element: <PollAgentsTab />,
      },
    ],
  },
  {
    label: 'Довідники',
    tabs: [
      { id: 'enterprises', label: 'Підприємства', icon: <IconBuildingFactory2 size={16} />, element: <EnterprisesTab /> },
      { id: 'calc-types', label: 'Типи обчислювачів', icon: <IconCategory size={16} />, element: <CalcTypesTab /> },
      { id: 'event-types', label: 'Типи подій', icon: <IconListDetails size={16} />, element: <EventTypesTab /> },
      { id: 'manufacturers', label: 'Виробники', icon: <IconDeviceDesktop size={16} />, element: <DeviceMappingsTab /> },
      { id: 'correctors', label: 'Типи коректорів', icon: <IconDeviceDesktop size={16} />, element: <CorrectorTypesTab /> },
    ],
  },
]

// Only where the backend says the updater is set up (UPDATER_ENABLED): the
// Windows server runs without Docker and is updated by hand, and a tab there
// would be a button that can only fail.
const SYSTEM_UPDATE_TAB: TabDef = {
  id: 'system-update',
  label: 'Версія програми',
  icon: <IconCloudDownload size={16} />,
  element: <SystemUpdateTab />,
}

function withSystemUpdate(groups: GroupDef[], enabled: boolean): GroupDef[] {
  if (!enabled) return groups
  return groups.map((g) =>
    g.label === 'Система' ? { ...g, tabs: [...g.tabs, SYSTEM_UPDATE_TAB] } : g,
  )
}

export function AdminPage() {
  const { user } = useUser()
  const [activeTab, setActiveTab] = useLocalStorage({ sync: false, key: 'hlv-admin-tab', defaultValue: 'users' })
  // A tab asked for from another tab — the monitor sending somebody to the
  // enterprise card whose settings it shows but no longer edits. The request
  // is left standing until the destination has taken it, because the tab
  // switches first and the form opens on the next render. A request for the
  // tab alone has nobody else to take it.
  const wanted = useAdminNavigation((s) => s.tab)
  const forRow = useAdminNavigation((s) => s.enterpriseId ?? s.dpdLineId)
  const taken = useAdminNavigation((s) => s.taken)
  useEffect(() => {
    if (wanted && wanted !== activeTab) setActiveTab(wanted)
    if (wanted && forRow === null) taken()
  }, [wanted, forRow, activeTab, setActiveTab, taken])

  // The same, arriving by link from another browser tab (enterpriseEditHref).
  const [params, setParams] = useSearchParams()
  const openEnterprise = useAdminNavigation((s) => s.openEnterprise)
  useEffect(() => {
    const id = Number(params.get(EDIT_ENTERPRISE_PARAM))
    if (!params.has(EDIT_ENTERPRISE_PARAM)) return
    if (Number.isInteger(id) && id > 0) openEnterprise(id)
    const next = new URLSearchParams(params)
    next.delete(EDIT_ENTERPRISE_PARAM)
    setParams(next, { replace: true })
  }, [params, setParams, openEnterprise])

  const isAdmin = user?.role === 'admin'
  const { data: updater } = useQuery({
    queryKey: ['admin', 'system-update', 'enabled'],
    queryFn: systemUpdateApi.enabled,
    enabled: isAdmin,
    staleTime: Infinity,
    retry: false,
  })
  const groups = useMemo(() => withSystemUpdate(GROUPS, !!updater?.enabled), [updater?.enabled])
  const allTabs = useMemo(() => groups.flatMap((g) => g.tabs), [groups])

  if (!isAdmin) {
    return (
      <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
        Доступ лише для адміністраторів
      </Alert>
    )
  }

  const active = allTabs.find((t) => t.id === activeTab) ?? allTabs[0]

  return (
    <Box
      style={{
        display: 'flex',
        gap: 'var(--mantine-spacing-md)',
        height: 'calc(100dvh - 100px)',
        minHeight: 420,
      }}
    >
      <Paper
        withBorder
        radius="md"
        style={{ width: 250, flexShrink: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <ScrollArea style={{ flex: 1 }} type="hover">
          <Box p={6}>
            {groups.map((group) => (
              <Box key={group.label} mb={4}>
                <Text size="xs" fw={700} tt="uppercase" c="dimmed" px="xs" py={6}>
                  {group.label}
                </Text>
                {group.tabs.map((tab) => (
                  <NavLink
                    key={tab.id}
                    label={tab.label}
                    leftSection={tab.icon}
                    active={tab.id === active.id}
                    onClick={() => setActiveTab(tab.id)}
                    color="petrol"
                    variant="light"
                    style={{ borderRadius: 6 }}
                  />
                ))}
              </Box>
            ))}
          </Box>
        </ScrollArea>
      </Paper>

      {/*
        A plain scrollable box rather than a ScrollArea: tabs whose tables scroll
        internally set height:100%, which only resolves against a parent with a
        definite height. With a nested ScrollArea viewport it did not, so those
        tables grew to full length and the whole panel scrolled instead.
      */}
      <Paper
        withBorder
        radius="md"
        style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <Box p="md" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {active.element}
        </Box>
      </Paper>
    </Box>
  )
}
