import { LogIn, LogOut, Monitor, Moon, Settings, Sun } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useNavigate } from 'react-router';
import { usePreferences } from '@/app/preferences';
import { useIdentity, useLogout } from '@/auth/session';
import { Avatar } from '@/design-system/avatar';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from '@/design-system/menu';
import { toast } from '@/design-system/toast';

export function UserMenu() {
  const identity = useIdentity();
  const catalog = useCatalog();
  const logout = useLogout();
  const navigate = useNavigate();
  const { theme, update } = usePreferences();
  return (
    <Menu>
      <MenuTrigger className="touch-target rounded-full">
        <Avatar name={identity.name} id={identity.id} decorative />
        <span className="sr-only">Account menu for {identity.name}</span>
      </MenuTrigger>
      <MenuContent className="w-60">
        <div className="px-2 py-2">
          <div className="truncate text-base font-medium">{identity.name}</div>
          <div className="text-sm text-muted">{catalog.roleLabel(identity.role)}</div>
        </div>
        <MenuSeparator />
        <MenuLabel>Theme</MenuLabel>
        <MenuRadioGroup value={theme} onValueChange={(v) => update({ theme: v as typeof theme })}>
          <MenuRadioItem value="system"><Monitor aria-hidden="true" /> System</MenuRadioItem>
          <MenuRadioItem value="light"><Sun aria-hidden="true" /> Light</MenuRadioItem>
          <MenuRadioItem value="dark"><Moon aria-hidden="true" /> Dark</MenuRadioItem>
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem onSelect={() => navigate('/settings')}><Settings aria-hidden="true" /> Settings</MenuItem>
        {/* 0.13.0: one live session per account. Signing in again here ends the account's other sessions. */}
        <MenuItem onSelect={() => navigate('/login?reauth=1')}><LogIn aria-hidden="true" /> Sign in again…</MenuItem>
        <MenuItem
          onSelect={() =>
            logout.mutate(undefined, {
              onSuccess: () => navigate('/login', { replace: true }),
              onError: (error) => {
                toast.fromError(error, 'Signed out locally');
                navigate('/login', { replace: true });
              },
            })
          }
        >
          <LogOut aria-hidden="true" /> Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
