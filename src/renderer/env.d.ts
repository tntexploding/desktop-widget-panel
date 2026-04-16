/// <reference types="vite/client" />

declare module '*.css' {
  const content: Record<string, string>;
  export default content;
}

declare module 'react-grid-layout/css/styles.css';
declare module 'react-resizable/css/styles.css';