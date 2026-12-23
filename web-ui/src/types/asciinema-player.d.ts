declare module 'asciinema-player' {
  export interface PlayerOptions {
    cols?: number;
    rows?: number;
    autoPlay?: boolean;
    preload?: boolean;
    loop?: boolean;
    startAt?: number | string;
    speed?: number;
    idleTimeLimit?: number;
    theme?: string;
    fit?: 'width' | 'height' | 'both' | false;
    terminalFontFamily?: string;
  }

  export interface PlayerInstance {
    dispose: () => void;
    play: () => void;
    pause: () => void;
    seek: (location: number | string) => Promise<void>;
  }

  export function create(
    src: string | { data: string },
    container: HTMLElement,
    options?: PlayerOptions,
  ): PlayerInstance;
}

