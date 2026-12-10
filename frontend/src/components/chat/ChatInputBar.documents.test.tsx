import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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
  it('offers an enabled file menu item, accepts selection, and removes a draft file', () => {
    const { container, onPickFile, onFileSelect, onRemoveDocument } = renderInput();
    const item = screen.getByRole('menuitem', { name: /افزودن فایل/ });
    expect(item).not.toHaveAttribute('aria-disabled', 'true');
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
  it('offers the branded paths and prepares an editable draft without sending', () => {
    const onInputChange = vi.fn();
    const { onSendMessage } = renderInput({
      documentAttachments: [], attachmentMenuOpen: false, showStarterTools: true, onInputChange
    });
    expect(screen.getByRole('region', { name: 'جرقه‌های شروع' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /ایده را بپرور/ }));
    expect(onInputChange).toHaveBeenCalledWith('برای این ایده چند مسیر خلاقانه پیشنهاد بده.');
    expect(screen.getByRole('textbox', { name: 'نوشتن پیام' })).toHaveFocus();
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('opens the file picker for the file path without sending', () => {
    const onInputChange = vi.fn();
    const { onPickFile, onSendMessage } = renderInput({
      documentAttachments: [], attachmentMenuOpen: false, showStarterTools: true,
      onInputChange
    });
    fireEvent.click(screen.getByRole('button', { name: /فایل را بفهم/ }));
    expect(onInputChange).toHaveBeenCalledWith('این فایل را خلاصه کن و نکات مهمش را جدا بنویس.');
    expect(onPickFile).toHaveBeenCalledOnce();
    expect(onSendMessage).not.toHaveBeenCalled();
  });
});

describe('chat composer modes', () => {
  it('can be reached with menu navigation and closes the menu when selected', () => {
    const onToggleCodeMode = vi.fn();
    const onAttachmentMenuOpenChange = vi.fn();
    renderInput({ codeMode: true, onToggleCodeMode, onAttachmentMenuOpenChange });

    const imageItem = screen.getByRole('menuitem', { name: /افزودن تصویر/ });
    const codeItem = screen.getByRole('menuitemcheckbox', { name: /حالت کد/, checked: true });
    expect(codeItem).toHaveFocus();
    fireEvent.keyDown(codeItem, { key: 'ArrowDown' });
    expect(imageItem).toHaveFocus();
    fireEvent.keyDown(imageItem, { key: 'Home' });
    expect(codeItem).toHaveFocus();
    fireEvent.click(codeItem);
    expect(onToggleCodeMode).toHaveBeenCalledOnce();
    expect(onAttachmentMenuOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('offers a shortcut to turn the active mode off and returns focus to the plus button', () => {
    const onToggleCodeMode = vi.fn();
    renderInput({ attachmentMenuOpen: false, codeMode: true, onToggleCodeMode });

    const tools = screen.getByRole('button', { name: /ابزارهای پیام، حالت کد روشن است/ });
    expect(tools).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menuitemcheckbox', { name: /حالت کد/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'حالت کد' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'خاموش کردن حالت کد' }));
    expect(onToggleCodeMode).toHaveBeenCalledOnce();
    expect(tools).toHaveFocus();
  });

  it('only offers inactive deep search inside the plus menu and closes the menu on activation', () => {
    const onToggle = vi.fn();
    const onAttachmentMenuOpenChange = vi.fn();
    const webSearch = {
      options: { enabled: true, levels: [{ level: 'medium' as const, label: 'متوسط' }] },
      level: 'medium' as const,
      on: false,
      onToggle,
      onSelectLevel: vi.fn()
    };
    const closed = renderInput({ attachmentMenuOpen: false, webSearch });
    expect(screen.queryByText('جستجوی عمیق')).not.toBeInTheDocument();
    closed.unmount();

    renderInput({ webSearch, onAttachmentMenuOpenChange });
    const search = screen.getByRole('menuitemcheckbox', { name: 'جستجوی عمیق' });
    fireEvent.keyDown(screen.getByRole('menuitemcheckbox', { name: /حالت کد/ }), { key: 'ArrowDown' });
    expect(search).toHaveFocus();
    fireEvent.click(search);
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(true);
    expect(onAttachmentMenuOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });
});
