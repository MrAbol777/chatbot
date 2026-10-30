import { Component, ErrorInfo, ReactNode } from 'react';
import { Button } from '../../design-system/components';

type Props = {
  // A new key (the page id) resets a failed section when the admin moves on.
  children: ReactNode;
  label: string;
};

type State = { failed: boolean };

// One broken page must not blank the whole admin panel: the shell, navigation
// and every other page stay usable, and the failed page can be retried.
export default class SectionBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[admin] section failed', this.props.label, error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="admin-section-error" role="alert">
        <strong>بخش «{this.props.label}» بارگذاری نشد</strong>
        <p>مشکلی در نمایش این صفحه پیش آمد. بقیهٔ پنل سالم است؛ دوباره تلاش کنید.</p>
        <Button type="button" variant="secondary" onClick={() => this.setState({ failed: false })}>تلاش دوباره</Button>
      </div>
    );
  }
}
