import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatInputBar } from './ChatInputBar';
import type { DocumentAttachment } from '../../types/chat.types';

const file = new File(['این یک متن است'], 'درس.txt', { type: 'text/plain' });
const documentAttachment: DocumentAttachment = { id: 'local-1', file, status: 'pending' };

function renderInput(overrides: Partial<React.ComponentProps<typeof ChatInputBar>> = {}) {
  const onPickFile = vi.fn();
  const onFileSelect = vi.fn();
  const onRemoveDocument = vi.fn();
  const onSendMessage = vi.fn();
  const props: React.ComponentProps<typeof ChatInputBar> = {
    attachments: [], documentAttachments: [documentAttachment], isMobileKeyboardOpen: false, onRemoveDocument,
    onRetryUpload: vi.fn(), onRemoveAttachment: vi.fn(),
    isRecording: false, isSending: false, shouldShowSendAction: true, canSendMessage: true,
    inputValue: '', codeMode: false, onToggleCodeMode: vi.fn(), onInputChange: vi.fn(), onSendMessage, onStopResponse: vi.fn(),
    onStartRecording: vi.fn(), onConfirmRecording: vi.fn(), onCancelRecording: vi.fn(),
    attachmentMenuOpen: true, onAttachmentMenuOpenChange: vi.fn(),
    onPickImage: vi.fn(), onPickCamera: vi.fn(), onPickFile,
    cameraInputRef: React.createRef<HTMLInputElement>(), imageInputRef: React.createRef<HTMLInputElement>(),
    fileInputRef: React.createRef<HTMLInputElement>(), imageAccept: 'image/jpeg',
    onImageSelect: vi.fn(), onFileSelect, onDropFiles: vi.fn(),
    messageInputRef: React.createRef<HTMLTextAreaElement>(), attachmentBoxRef: React.createRef<HTMLDivElement>(),
    inputAreaRef: React.createRef<HTMLElement>(), setIsMobileKeyboardOpen: vi.fn(),
    keyboardDismissedWhileFocusedRef: { current: false }, showStarterTools: false,
    onOpenStarterIdeas: vi.fn(), ...overrides
  };
  const rendered = render(<ChatInputBar {...props} />);
  return { ...rendered, onPickFile, onFileSelect, onRemoveDocument, onSendMessage };
}

describe('chat document attachment control', () => {
  it('offers an enabled file menu item with format hint, accepts selection, and removes a draft file', () => {
    const { container, onPickFile, onFileSelect, onRemoveDocument } = renderInput();
    const item = screen.getByRole('menuitem', { name: /افزودن فایل/ });
    expect(item).not.toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveTextContent('PDF · TXT · Markdown');
    expect(screen.getByRole('menuitem', { name: /افزودن تصویر/ })).toHaveTextContent('JPG · PNG · WebP');
    fireEvent.click(item);
    expect(onPickFile).toHaveBeenCalledOnce();
    const input = container.querySelector('input[type="file"][accept^=".pdf"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFileSelect).toHaveBeenCalledOnce();
    expect(screen.getByText('درس.txt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'حذف فایل درس.txt' }));
    expect(onRemoveDocument).toHaveBeenCalledWith('local-1');
  });

  it('accepts files dropped onto the composer without sending the draft', () => {
    const onDropFiles = vi.fn();
    const { container, onSendMessage } = renderInput({ onDropFiles });
    const composer = container.querySelector('footer')!;
    const transfer = { types: ['Files'], files: [file], dropEffect: '' };
    fireEvent.dragOver(composer, { dataTransfer: transfer });
    expect(transfer.dropEffect).toBe('copy');
    expect(composer).toHaveAttribute('data-file-drag-over', 'true');
    fireEvent.drop(composer, { dataTransfer: transfer });
    expect(onDropFiles).toHaveBeenCalledWith([file]);
    expect(composer).not.toHaveAttribute('data-file-drag-over');
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('does not send Enter while a Persian IME composition is active', () => {
    const { onSendMessage } = renderInput();
    const textarea = screen.getByRole('textbox', { name: 'نوشتن پیام' });
    fireEvent.compositionStart(textarea);
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true });
    expect(onSendMessage).not.toHaveBeenCalled();
    fireEvent.compositionEnd(textarea);
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(onSendMessage).toHaveBeenCalledOnce();
  });

  it('keeps the file list available from a compact summary while the keyboard is open', () => {
    const { onRemoveDocument } = renderInput({ isMobileKeyboardOpen: true });
    const summary = screen.getByRole('button', { name: /۱ فایل انتخاب‌شده/ });
    expect(summary).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'حذف فایل درس.txt' })).not.toBeInTheDocument();
    fireEvent.click(summary);
    expect(screen.getByText('آمادهٔ ارسال')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'حذف فایل درس.txt' }));
    expect(onRemoveDocument).toHaveBeenCalledWith('local-1');
  });
});

describe('chat quick starts', () => {
  it('offers natural starter paths and prepares an editable prompt stem without sending', () => {
    const onInputChange = vi.fn();
    const { onSendMessage } = renderInput({
      documentAttachments: [], attachmentMenuOpen: false, showStarterTools: true, onInputChange
    });
    expect(screen.getByRole('region', { name: 'جرقه‌های شروع' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /ایده‌پردازی و طوفان فکری/ }));
    expect(onInputChange).toHaveBeenCalledWith('برای این موضوع چند ایده و مسیر تازه پیشنهاد بده: ');
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('starts the file summary flow without injecting a dangling prompt prematurely', () => {
    const onInputChange = vi.fn();
    const onStartFileSummary = vi.fn();
    const { onPickFile, onSendMessage } = renderInput({
      documentAttachments: [], attachmentMenuOpen: false, showStarterTools: true,
      onInputChange, onStartFileSummary
    });
    fireEvent.click(screen.getByRole('button', { name: /تحلیل و خلاصهٔ فایل/ }));
    expect(onStartFileSummary).toHaveBeenCalledOnce();
    expect(onInputChange).not.toHaveBeenCalled();
    expect(onPickFile).not.toHaveBeenCalled();
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('shows send and voice actions side by side and keeps send disabled when empty', () => {
    renderInput({
      documentAttachments: [], attachmentMenuOpen: false, shouldShowSendAction: false, canSendMessage: false
    });
    expect(screen.getByRole('button', { name: 'ورودی صوتی' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ارسال پیام' })).toBeDisabled();
  });
});

describe('chat composer modes', () => {
  const mockCoarsePointer = (matches: boolean) => {
    const originalMatchMedia = window.matchMedia;
    const matchMediaSpy = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(pointer: coarse)' ? matches : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }));
    Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: matchMediaSpy });
    return () => {
      Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: originalMatchMedia });
    };
  };

  it('keeps the plus menu focused on attachments with keyboard navigation and no duplicated mode toggles', () => {
    const restoreMatchMedia = mockCoarsePointer(false);
    try {
      const webSearch = {
        options: { enabled: true, levels: [{ level: 'medium' as const, label: 'متوسط' }] },
        level: 'medium' as const,
        on: false,
        onToggle: vi.fn(),
        onSelectLevel: vi.fn()
      };
      renderInput({ codeMode: true, webSearch });

      const menu = screen.getByRole('menu', { name: 'پیوست‌ها' });
      const imageItem = within(menu).getByRole('menuitem', { name: /افزودن تصویر/ });
      const fileItem = within(menu).getByRole('menuitem', { name: /افزودن فایل/ });

      expect(imageItem).toHaveFocus();
      expect(within(menu).queryByRole('menuitemcheckbox')).not.toBeInTheDocument();
      expect(within(menu).queryByText(/حالت کد/)).not.toBeInTheDocument();
      expect(within(menu).queryByText(/جستجوی عمیق/)).not.toBeInTheDocument();

      fireEvent.keyDown(imageItem, { key: 'ArrowDown' });
      expect(fileItem).toHaveFocus();
      fireEvent.keyDown(fileItem, { key: 'ArrowUp' });
      expect(imageItem).toHaveFocus();
      fireEvent.keyDown(imageItem, { key: 'End' });
      expect(fileItem).toHaveFocus();
      fireEvent.keyDown(fileItem, { key: 'Home' });
      expect(imageItem).toHaveFocus();
    } finally {
      restoreMatchMedia();
    }
  });

  it('shows camera only on coarse-pointer touch devices and shows drag hint on desktop', () => {
    const restoreDesktop = mockCoarsePointer(false);
    try {
      const { unmount } = renderInput();
      expect(screen.queryByRole('menuitem', { name: /دوربین/ })).not.toBeInTheDocument();
      expect(screen.getByText('یا فایل را مستقیم اینجا رها کن')).toBeInTheDocument();
      unmount();
    } finally {
      restoreDesktop();
    }

    const restoreTouch = mockCoarsePointer(true);
    try {
      renderInput();
      expect(screen.getByRole('menuitem', { name: /دوربین/ })).toBeInTheDocument();
      expect(screen.queryByText('یا فایل را مستقیم اینجا رها کن')).not.toBeInTheDocument();
    } finally {
      restoreTouch();
    }
  });

  it('opens the attachment menu below the composer on starter screen and above when docked low', () => {
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 800 });
    const getBoundingClientRectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('composer-row')) {
        return { top: 260, bottom: 360, left: 100, right: 800, width: 700, height: 100, x: 100, y: 260, toJSON: () => ({}) } as DOMRect;
      }
      return { top: 320, bottom: 354, left: 750, right: 784, width: 34, height: 34, x: 750, y: 320, toJSON: () => ({}) } as DOMRect;
    });

    try {
      const { unmount } = renderInput({ showStarterTools: true });
      expect(screen.getByRole('menu', { name: 'پیوست‌ها' })).toHaveAttribute('data-placement', 'below');
      unmount();

      getBoundingClientRectSpy.mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('composer-row')) {
          return { top: 640, bottom: 740, left: 100, right: 800, width: 700, height: 100, x: 100, y: 640, toJSON: () => ({}) } as DOMRect;
        }
        return { top: 700, bottom: 734, left: 750, right: 784, width: 34, height: 34, x: 750, y: 700, toJSON: () => ({}) } as DOMRect;
      });
      renderInput({ showStarterTools: false });
      expect(screen.getByRole('menu', { name: 'پیوست‌ها' })).toHaveAttribute('data-placement', 'above');
    } finally {
      getBoundingClientRectSpy.mockRestore();
      Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: originalInnerHeight });
    }
  });

  it('exposes quick mode toggles and search-depth popover on the composer toolbar', () => {
    const onToggleCodeMode = vi.fn();
    const onWebToggle = vi.fn();
    const onSelectLevel = vi.fn();
    const webSearch = {
      options: {
        enabled: true,
        levels: [
          { level: 'low' as const, label: 'سریع' },
          { level: 'medium' as const, label: 'متوسط' },
          { level: 'high' as const, label: 'عمیق' }
        ]
      },
      level: 'medium' as const,
      on: true,
      onToggle: onWebToggle,
      onSelectLevel
    };
    const { unmount } = renderInput({
      attachmentMenuOpen: false,
      codeMode: true,
      onToggleCodeMode,
      webSearch
    });

    const codeChip = screen.getByRole('button', { name: 'حالت کد' });
    expect(codeChip).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(codeChip);
    expect(onToggleCodeMode).toHaveBeenCalledOnce();

    const webChip = screen.getByRole('button', { name: 'جستجوی عمیق' });
    expect(webChip).toHaveAttribute('aria-pressed', 'true');

    const levelTrigger = screen.getByRole('button', { name: 'سطح جستجو: متوسط' });
    expect(levelTrigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(levelTrigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(levelTrigger);

    expect(levelTrigger).toHaveAttribute('aria-expanded', 'true');
    const levelMenu = screen.getByRole('menu', { name: 'عمق جستجوی وب' });
    expect(within(levelMenu).getByText('کوتاه و سریع')).toBeInTheDocument();
    expect(within(levelMenu).getByText('متعادل')).toBeInTheDocument();
    expect(within(levelMenu).getByText('دقیق‌تر، کمی کندتر')).toBeInTheDocument();

    const activeOption = within(levelMenu).getByRole('menuitemradio', { name: /متوسط/ });
    expect(activeOption).toHaveAttribute('aria-checked', 'true');
    expect(activeOption).toHaveFocus();

    fireEvent.keyDown(activeOption, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'عمق جستجوی وب' })).not.toBeInTheDocument();
    expect(levelTrigger).toHaveFocus();

    fireEvent.click(levelTrigger);
    const lowOption = within(screen.getByRole('menu', { name: 'عمق جستجوی وب' })).getByRole(
      'menuitemradio',
      { name: /سریع/ }
    );
    fireEvent.click(lowOption);
    expect(onSelectLevel).toHaveBeenCalledWith('low');
    expect(screen.queryByRole('menu', { name: 'عمق جستجوی وب' })).not.toBeInTheDocument();
    expect(levelTrigger).toHaveFocus();

    unmount();
    renderInput({
      attachmentMenuOpen: false,
      webSearch: { ...webSearch, on: false }
    });
    expect(screen.queryByRole('button', { name: /سطح جستجو/ })).not.toBeInTheDocument();
  });
});
