import { useEffect } from 'react';

// The admin area is always dark. It does this by setting the page's color mode
// to dark for as long as an admin screen is mounted, and puts the original
// value back when it unmounts.
//
// It deliberately never goes through persistColorMode: nothing is written to
// storage, so the saved light/dark preference of the user-facing app is never
// changed. The user app applies its own preference when it loads.
export function useForcedDarkMode(): void {
  useEffect(() => {
    const root = document.documentElement;
    const previousMode = root.getAttribute('data-color-mode');
    const previousScheme = root.style.colorScheme;

    const force = () => {
      if (root.getAttribute('data-color-mode') !== 'dark') root.setAttribute('data-color-mode', 'dark');
      if (root.style.colorScheme !== 'dark') root.style.colorScheme = 'dark';
    };
    force();

    // The shared color-mode sync can re-apply the user's preference (for
    // example when the operating system theme changes); keep the admin dark.
    const observer = new MutationObserver(force);
    observer.observe(root, { attributes: true, attributeFilter: ['data-color-mode', 'style'] });

    return () => {
      observer.disconnect();
      if (previousMode === null) root.removeAttribute('data-color-mode');
      else root.setAttribute('data-color-mode', previousMode);
      root.style.colorScheme = previousScheme;
    };
  }, []);
}
