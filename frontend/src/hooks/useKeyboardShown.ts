import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * Whether the on-screen keyboard is up. iOS says so as the keyboard starts to slide in, Android
 * once it is shown. Use it to drop the bottom safe-area padding while the keyboard covers the
 * home indicator, so a bar above the keyboard doesn't float with an empty gap under it.
 */
export function useKeyboardShown() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subs = [Keyboard.addListener(show, () => setShown(true)), Keyboard.addListener(hide, () => setShown(false))];
    return () => subs.forEach((s) => s.remove());
  }, []);
  return shown;
}
