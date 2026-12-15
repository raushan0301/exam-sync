import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { scrollToSection } from '@/components/exam-session/ExamSessionDetailView';

describe('jumping to a section of an exam session', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('follows the section while sections above it load, and stops as soon as the person scrolls', () => {
    let resized = () => {};
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) {
        resized = cb;
      }
      observe() {}
      disconnect() {
        resized = () => {};
      }
    });
    document.body.innerHTML = '<main><div><section id="s"></section></div></main>';
    const panel = document.querySelector('main')!;
    const section = document.getElementById('s')!;
    const scrollTo = vi.fn();
    panel.scrollTo = scrollTo as never;
    let top = 500;
    section.getBoundingClientRect = () => ({ top }) as DOMRect;

    scrollToSection(section, 'smooth');
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 484, behavior: 'smooth' });
    top = 900; // the student list above has loaded
    act(() => resized());
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 884, behavior: 'smooth' });

    window.dispatchEvent(new Event('wheel'));
    act(() => resized());
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
});
