import { Component, ErrorInfo, ReactNode } from 'react';
import { api } from '../lib/api';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Неизвестная ошибка' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('RoyPC UI error:', error, info);
    api.setHotkeysPaused(false).catch(() => {});
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center bg-[#060608] p-6 text-center text-zinc-100">
          <div className="max-w-md rounded-2xl border border-rose-500/35 bg-[#0D0C14] p-6 shadow-2xl">
            <h2 className="text-base font-bold text-white">
              Произошла ошибка интерфейса
            </h2>
            <p className="mt-2 text-xs text-zinc-400">{this.state.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="mt-4 rounded-xl bg-gradient-to-r from-violet-600 to-rose-600 px-5 py-2 text-xs font-semibold text-white hover:brightness-110"
            >
              Перезагрузить интерфейс
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
