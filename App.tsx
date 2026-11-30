import {
  LibreFranklin_400Regular,
  LibreFranklin_500Medium,
  LibreFranklin_600SemiBold,
  LibreFranklin_700Bold,
  LibreFranklin_800ExtraBold,
  LibreFranklin_900Black,
  useFonts,
} from '@expo-google-fonts/libre-franklin';
import { Newsreader_400Regular_Italic, Newsreader_500Medium_Italic } from '@expo-google-fonts/newsreader';
import type { Session } from '@supabase/supabase-js';
import * as Haptics from 'expo-haptics';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getGuestQuota, guestConfig, guestMode, guestTrialFlag, signInAsGuest } from './src/lib/api';
import { clearScanIntent, hasScanIntent, rememberScanIntent, syncScanPath, wantsScanOnLoad } from './src/config/scanRoute';
import { useScanLink } from './src/lib/scanLink';
import { isGuestUser, type GuestQuota } from './src/lib/guestTrial';
import { GuestScanPrompt } from './src/components/GuestScanPrompt';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { applyStrictMode } from './src/lib/display';
import { recordScan } from './src/lib/history';
import { getPrefs, usePrefs } from './src/lib/prefs';
import type { Photo } from './src/lib/photo';
import { runScan } from './src/lib/scan';
import { finishScanTiming, markScanPainted, noteScan } from './src/lib/scanTiming';
import { isConfigured, supabase } from './src/lib/supabase';
import { placeholderResults } from './src/placeholderResults';
import { CameraScreen } from './src/screens/CameraScreen';
import { ResultScreen, type ScanState } from './src/screens/ResultScreen';
import { ReadingMascotPreload } from './src/components/ReadingMascot';
import type { Sheet } from './src/components/Chrome';
import { syncProfile } from './src/lib/account';
import { MenuScreen } from './src/screens/MenuScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { SignInScreen } from './src/screens/SignInScreen';
import { colors } from './src/theme';
import type { ScanResult, Verdict } from './src/types';

// Without Supabase settings in .env the app runs in demo mode: no sign-in, fake results.
const DEMO_TAGLINE = 'Demo mode · fake results';
let demoCount = 0;
const demoScan = () =>
  new Promise<ScanResult>((resolve) =>
    setTimeout(() => resolve(placeholderResults[demoCount++ % placeholderResults.length]), 1600),
  );

/** One scan, from the shutter tap: `photoUri` is null while the camera is still taking the photo. */
type Scan = { id: number; startedAt: number; photoUri: string | null; photoShown: boolean; state: ScanState };

const verdictHaptic: Record<Verdict, Haptics.NotificationFeedbackType> = {
  CLEAN: Haptics.NotificationFeedbackType.Success,
  OKAY: Haptics.NotificationFeedbackType.Warning,
  BAD: Haptics.NotificationFeedbackType.Error,
};

export default function App() {
  const [fontsLoaded] = useFonts({
    LibreFranklin_400Regular,
    LibreFranklin_500Medium,
    LibreFranklin_600SemiBold,
    LibreFranklin_700Bold,
    LibreFranklin_800ExtraBold,
    LibreFranklin_900Black,
    Newsreader_400Regular_Italic,
    Newsreader_500Medium_Italic,
  });
  const [session, setSession] = useState<Session | null | undefined>(isConfigured ? undefined : null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [scan, setScan] = useState<Scan | null>(null);
  const scanId = useRef(0);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const prefs = usePrefs();
  const [trial, setTrial] = useState<GuestQuota | null | undefined>(guestTrialFlag ? undefined : null);
  const [quota, setQuota] = useState<GuestQuota | null>(null);
  const [trialUnavailable, setTrialUnavailable] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const capturing = useRef(false);
  // The scan the last shutter tap started, until its photo arrives.
  const pendingShot = useRef<number | null>(null);
  const guest = isGuestUser(session?.user);
  const trialVisitor = Boolean(trial && (!session || guest));

  useEffect(() => {
    if (guestTrialFlag && isConfigured) void guestConfig().then(setTrial);
    else setTrial(null);
  }, []);

  useEffect(() => {
    if (!isConfigured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    let current = true;
    setQuota(null);
    if (session && !guest) {
      setPrompt(false);
      setSignInOpen(false);
      setTrialUnavailable(false);
    } else if (session && guest && trial) {
      void getGuestQuota().then((value) => {
        if (!current) return;
        setQuota(value);
        if (!value || value.remaining === 0) {
          setTrialUnavailable(!value);
          setPrompt(true);
        }
      });
    }
    return () => { current = false; };
  }, [session?.user.id, guest, trial]);

  // Signing out (or deleting the account) returns to the sign-in screen.
  // Testing builds start a guest session instead, so there is no Google sign-in step.
  const [guestFailed, setGuestFailed] = useState(false);
  useEffect(() => {
    if (session === null && isConfigured) {
      setScan(null);
      setSheet(null);
      if (guestMode && !guestTrialFlag && !guestFailed) signInAsGuest().then((err) => err && setGuestFailed(true));
    }
  }, [session, guestFailed]);

  // Signed in: load the name and settings from the profile (unsynced local changes are sent first).
  const userId = session?.user.id;
  useEffect(() => {
    if (userId) syncProfile();
  }, [userId]);

  // The shutter tap: the reading screen (and its mascot) starts now, while the camera is still taking the photo.
  const handleShutter = () => {
    if (capturing.current) return false;
    if (trialVisitor && (trialUnavailable || quota?.remaining === 0)) { setPrompt(true); return false; }
    capturing.current = true;
    const id = ++scanId.current;
    pendingShot.current = id;
    setScan({ id, startedAt: performance.now(), photoUri: null, photoShown: false, state: { status: 'reading' } });
    return true;
  };

  // No photo after all (the camera failed, or the web camera found it too blurry): back to the scanner.
  const handleCaptureFailed = () => {
    const id = pendingShot.current;
    pendingShot.current = null;
    if (id === null || id !== scanId.current) return;
    capturing.current = false;
    scanId.current++;
    setScan(null);
  };

  const handleCapture = async (photo: Photo) => {
    const id = pendingShot.current;
    pendingShot.current = null;
    // Ignore a photo for a scan that was left before it arrived (a link back to the scanner).
    if (id === null || id !== scanId.current) return;
    const photoUri = photo.uri;
    const update = (change: Partial<Scan>) => setScan((s) => (s && s.id === id ? { ...s, ...change } : s));
    update({ photoUri });
    let buzzed = false;
    let recorded = false;
    // Also runs after user-initiated lists retries, which reserve another paid reader call.
    const refreshQuota = async () => {
      if (!trialVisitor) return;
      const value = await getGuestQuota();
      if (id !== scanId.current || (sessionRef.current && !isGuestUser(sessionRef.current.user))) return;
      setQuota(value);
      if (!value || value.remaining === 0) { setTrialUnavailable(!value); setPrompt(true); }
    };
    // Ignore anything that arrives after the user already left this scan.
    const show = (state: ScanState) => {
      if (id !== scanId.current) return;
      update({ state });
      if (state.status === 'error') {
        noteScan({ error: state.message });
        markScanPainted('error_on_screen');
        void refreshQuota();
      }
      if (state.status !== 'done') return;
      noteScan({ shown_verdict: state.result.verdict });
      markScanPainted('verdict_on_screen');
      if (!state.listsPending) markScanPainted('lists_on_screen');
      if (!state.listsPending) void refreshQuota();
      const { strict, haptics } = getPrefs();
      // Buzz when the first verdict appears; save to history once the ingredient lists are in.
      if (!buzzed && haptics) Haptics.notificationAsync(verdictHaptic[applyStrictMode(state.result, strict).verdict]).catch(() => {});
      buzzed = true;
      if (!recorded && !state.listsPending) {
        recorded = true;
        recordScan(state.result);
      }
    };
    try {
      if (!isConfigured) {
        show({ status: 'done', result: await demoScan() });
        return;
      }
      // Create nothing on first open: only the first intentional scan starts a guest account.
      if (trialVisitor && !session) {
        const error = await signInAsGuest();
        if (error) {
          setTrialUnavailable(true);
          setPrompt(true);
          show({ status: 'error', message: error });
          return;
        }
      }
      // One verdict, shown once Jev and Claude have both answered (or Jev's wait has passed).
      let shown = false;
      await runScan(photo, (u) => {
        shown = true;
        show(u);
      });
      if (!shown) show({ status: 'error', message: "Couldn't read the label. Try again." });
    } catch (e) {
      show({ status: 'error', message: e instanceof Error ? e.message : "Couldn't read the label." });
    } finally {
      capturing.current = false;
      if (id === scanId.current) finishScanTiming();
    }
  };

  const handleScanAnother = () => {
    if (trialVisitor && (trialUnavailable || quota?.remaining === 0)) { setPrompt(true); return; }
    scanId.current++;
    setScan(null);
  };

  const tagline = isConfigured ? undefined : DEMO_TAGLINE;
  const closeSheet = () => setSheet(null);
  // Strict mode is applied on the device to the verdict shown; the server result is kept as is.
  const shownState: ScanState | undefined =
    scan?.state.status === 'done' ? { ...scan.state, result: applyStrictMode(scan.state.result, prefs.strict) } : scan?.state;
  const ready = fontsLoaded && session !== undefined && trial !== undefined && !(guestMode && !guestTrialFlag && session === null && isConfigured && !guestFailed);
  const mustSignIn = isConfigured && (signInOpen || (!session && !trial) || (guest && !trial && !guestMode));
  const openSheet = (next: Sheet) => {
    if (next === 'profile' && trialVisitor) setSignInOpen(true);
    else setSheet(next);
  };

  // Reached the app on /scan (or deep-linked from the site with ?from=app): remember it, so a sign-in
  // round trip returns here instead of dropping the visitor on a bare camera screen. Recorded on the
  // first render, before the address-bar effect below could rewrite the path, and only once.
  const scanIntentRecorded = useRef(false);
  if (!scanIntentRecorded.current) {
    scanIntentRecorded.current = true;
    if (wantsScanOnLoad()) rememberScanIntent();
  }

  // Phones: a tap on "Scan a label" that reached the app (Universal Link, App Link or the custom
  // scheme) also means "scan". The scan screen is where the app starts, so nothing else to move — but
  // the counter changes on every link, so a repeat tap from the mascot website resets the screen again.
  const scanLinkCount = useScanLink();
  useEffect(() => {
    if (scanLinkCount === 0) return;
    // Invalidate any scan still in flight, so a reply for the old photo cannot replace the scanner.
    scanId.current++;
    capturing.current = false;
    setScan(null);
    setSheet(null);
    setPrompt(false);
    setSignInOpen(false);
  }, [scanLinkCount]);

  // Keep the address bar in step with what is on screen: /scan while the scanner is showing, / otherwise.
  // While a sign-in started from /scan is in progress, the address stays on /scan so the redirect target
  // survives: Google returns to the origin root, and this puts /scan back once the session arrives.
  const scannerOnScreen = ready && !mustSignIn && scan === null && sheet === null;
  useEffect(() => {
    if (!ready) return;
    if (scannerOnScreen) {
      clearScanIntent();
      syncScanPath(true);
      return;
    }
    // Signing in after asking for the scanner: hold the /scan address rather than rewriting it to /.
    if (mustSignIn && hasScanIntent()) {
      syncScanPath(true);
      return;
    }
    syncScanPath(false);
  }, [ready, scannerOnScreen, mustSignIn]);

  return (
    <SafeAreaProvider>
      {/* Dark icons on the Website Mint screens (sign-in, Profile, Menu); light over the camera and result. */}
      <StatusBar style={mustSignIn || sheet !== null ? 'dark' : 'light'} />
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <ReadingMascotPreload />
        {ready &&
          (mustSignIn ? (
            <SignInScreen onBack={trialVisitor ? () => setSignInOpen(false) : undefined} />
          ) : (
            <>
              {/* Stays mounted under the result so the camera stream survives "Scan another". */}
              {/* Stays live under the reading screen until the frozen photo has drawn, so there is no blank frame. */}
              <CameraScreen active={(!scan || !scan.photoShown) && sheet === null && !prompt} onShutter={handleShutter} onCapture={handleCapture} onCaptureFailed={handleCaptureFailed} onOpenSheet={openSheet} tagline={tagline}
                freeScans={trialVisitor && !trialUnavailable ? (session ? quota?.remaining : trial?.remaining) : undefined}
                onSignIn={trialVisitor ? () => setSignInOpen(true) : undefined} />
              {scan && (
                <View style={StyleSheet.absoluteFill}>
                  <ResultScreen
                    key={scan.id}
                    photoUri={scan.photoUri}
                    startedAt={scan.startedAt}
                    onPhotoShown={() => setScan((s) => (s && s.id === scan.id ? { ...s, photoShown: true } : s))}
                    state={shownState ?? scan.state}
                    onScanAnother={handleScanAnother}
                    onOpenSheet={openSheet}
                    gentle={prefs.gentle}
                    tagline={tagline}
                  />
                </View>
              )}
            </>
          ))}
        {ready && (
          <>
            <ProfileScreen visible={sheet === 'profile'} onClose={closeSheet} email={session?.user.email} />
            <MenuScreen visible={sheet === 'menu'} onClose={closeSheet} />
            <GuestScanPrompt visible={prompt && !mustSignIn} unavailable={trialUnavailable} onClose={() => setPrompt(false)} />
          </>
        )}
      </View>
    </SafeAreaProvider>
  );
}
