import { DropdownMenu as M } from 'radix-ui';
import { Check } from 'lucide-react';
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export const MenuGroup = M.Group;
export const MenuRadioGroup = M.RadioGroup;

const surface = 'z-50 min-w-48 overflow-hidden rounded-lg border border-border bg-surface p-1 text-ink shadow-lg animate-scale-in';
const item =
  'relative flex h-8 cursor-pointer select-none items-center gap-2 rounded-md px-2 text-base outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-2 [&_svg]:size-4 [&_svg]:text-muted';

export const MenuContent = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof M.Content>>(function MenuContent({ className, sideOffset = 6, align = 'end', ...props }, ref) {
  return (
    <M.Portal>
      <M.Content ref={ref} sideOffset={sideOffset} align={align} className={cn(surface, className)} {...props} />
    </M.Portal>
  );
});

export const MenuItem = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof M.Item> & { tone?: 'danger' }>(function MenuItem({ className, tone, ...props }, ref) {
  return <M.Item ref={ref} className={cn(item, tone === 'danger' && 'text-danger [&_svg]:text-danger', className)} {...props} />;
});

export const MenuRadioItem = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof M.RadioItem>>(function MenuRadioItem({ className, children, ...props }, ref) {
  return (
    <M.RadioItem ref={ref} className={cn(item, 'pr-8', className)} {...props}>
      {children}
      <M.ItemIndicator className="absolute right-2 inline-flex">
        <Check aria-hidden="true" />
      </M.ItemIndicator>
    </M.RadioItem>
  );
});

export function MenuLabel({ children }: { children: ReactNode }) {
  return <M.Label className="px-2 pb-1 pt-1.5 text-xs font-medium text-muted">{children}</M.Label>;
}

export function MenuSeparator() {
  return <M.Separator className="-mx-1 my-1 h-px bg-border" />;
}
