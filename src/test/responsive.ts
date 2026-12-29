const width = Number((import.meta as ImportMeta & { env?: { VITE_STORY_WIDTH?: string } }).env?.VITE_STORY_WIDTH);

export const storyMobile = Boolean(width && width < 600);
export const responsive = width ? {
  parameters: { viewport: { options: { measured: {
    name: `${width}px`, styles: { width: `${width}px`, height: '900px' },
  } } } },
  globals: { viewport: { value: 'measured', isRotated: false } },
  beforeEach: () => {
    if (window.innerWidth !== width) throw new Error(`Expected ${width}px, got ${window.innerWidth}px`);
    console.info(`Story viewport: ${window.innerWidth}px`);
  },
} : {};
