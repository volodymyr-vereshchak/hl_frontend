/** The phone interface over a given history, for tests. */
import { act, render } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { MobileApp } from '@/features/mobile/MobileApp'
import type { TrailItem } from '@/features/mobile/nav'
import { LanguageProvider } from '@/locales/LanguageContext'

/** As the app has it, except for the time an answer stays fresh. */
export const newClient = (staleTime = 0) =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime } },
  })

export function renderMobile(path: string, client = newClient()) {
  const router = createMemoryRouter(
    [
      { path: '/m/*', element: <MobileApp /> },
      { path: '*', element: <div>desktop</div> },
    ],
    { initialEntries: [path] },
  )
  const view = render(
    <MantineProvider env="test">
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <RouterProvider router={router} />
        </LanguageProvider>
      </QueryClientProvider>
    </MantineProvider>,
  )
  return {
    ...view,
    router,
    client,
    where: () => router.state.location.pathname + router.state.location.search,
    /** The screens underneath, the nearest last. */
    trail: () => ((router.state.location.state?.trail ?? []) as TrailItem[]).map((x) => x.screen),
    back: () => act(() => router.navigate(-1)),
  }
}
export type Phone = ReturnType<typeof renderMobile>
