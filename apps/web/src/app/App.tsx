import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { RouterProvider } from 'react-router';
import { LiveRegion } from '@/design-system/live-region';
import { Toaster } from '@/design-system/toast';
import { TooltipProvider } from '@/design-system/tooltip';
import { PreferencesProvider } from './preferences';
import { createQueryClient } from './query-client';
import { createRouter } from './router';

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(createRouter);
  return (
    <QueryClientProvider client={queryClient}>
      <PreferencesProvider>
        <TooltipProvider delayDuration={400} skipDelayDuration={200}>
          <RouterProvider router={router} />
          <Toaster />
          <LiveRegion />
        </TooltipProvider>
      </PreferencesProvider>
    </QueryClientProvider>
  );
}
