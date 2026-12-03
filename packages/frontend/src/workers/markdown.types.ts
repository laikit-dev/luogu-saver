import type { RenderMarkdownOptions } from '@luogu-saver-next/markdown-renderer';

export type MarkdownWorkerRequest =
    | {
          type?: 'render';
          id: number;
          markdown: string;
          options?: RenderMarkdownOptions;
      }
    | {
          type: 'cancel';
          id: number;
      };

export type MarkdownWorkerResponse =
    | {
          id: number;
          html: string;
      }
    | {
          id: number;
          error: string;
      };
