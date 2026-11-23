import { ReactNode } from 'react';

type ViewOnlyProps<T extends string> = {
  view: T;
  show: T;
  children: ReactNode;
};

// Renders its children only while their view is selected, so inactive views
// add no layout and their inputs are not in the tab order.
export function ViewOnly<T extends string>({ view, show, children }: ViewOnlyProps<T>) {
  return view === show ? <>{children}</> : null;
}
