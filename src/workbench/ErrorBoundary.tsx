import { Component, type ComponentType, type ReactNode } from "react";
import { logError } from "@/platform/errorLog";
import { Button, EmptyState } from "@/ui";

interface Props {
  /** Shown in logs to identify the failing contribution. */
  name: string;
  children: ReactNode;
  fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode);
  /** Changing this key clears a caught error so navigating to another tab/view recovers automatically. */
  resetKey?: string | number | null;
  /** Renders a built-in inline crash card with a Reload button when no custom `fallback` is given. */
  recoverable?: boolean;
}

interface State {
  error: Error | null;
  resetKey: string | number | null | undefined;
}

/** Isolates contributed UI so one failing feature can't take down the shell. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  componentDidCatch(error: Error) {
    logError(`[workbench] ${this.props.name} crashed`, error);
  }

  private reset = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      if (typeof this.props.fallback === "function") return this.props.fallback(this.state.error, this.reset);
      if (this.props.fallback !== undefined) return this.props.fallback;
      if (this.props.recoverable) {
        return (
          <EmptyState
            icon="warning"
            title="This view could not be displayed"
            actions={
              <Button size="small" onClick={this.reset}>
                Reload
              </Button>
            }
          >
            {this.state.error.message}
          </EmptyState>
        );
      }
      return null;
    }
    return this.props.children;
  }
}

/** Renders a component supplied through a slot or contribution. */
export function Slot<P extends object = object>({ component: C, ...props }: { component: ComponentType<P> } & P) {
  return <C {...(props as P)} />;
}
