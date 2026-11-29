import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, Pressable, ScrollView, StyleSheet,
  Alert, Platform, KeyboardAvoidingView, AppState, Animated, Easing, useWindowDimensions, Linking, ActivityIndicator,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts, Unbounded_800ExtraBold, Unbounded_900Black } from '@expo-google-fonts/unbounded';
import { DMSans_400Regular, DMSans_500Medium, DMSans_700Bold } from '@expo-google-fonts/dm-sans';
import Purchases from 'react-native-purchases';
import RevenueCatUI, { PAYWALL_RESULT } from 'react-native-purchases-ui';
import { ExtensionStorage } from '@bacons/apple-targets';

import MoodBackground from './MoodBackground';
import Store from './Store';
import ProSheet from './ProSheet';
import { startAds, adForRewrite, adStatus } from './ads';
import { withTimeout, offeringsWithRetry, getLastStoreError } from './rc';
import { TONES } from './tones';
import {
  API_URL, REVENUECAT_IOS_KEY, REVENUECAT_ANDROID_KEY, PRO_ENTITLEMENT,
} from './config';

SplashScreen.preventAutoHideAsync().catch(() => {});

const MAX_CHARS = 1000;
const INK = '#0b0b12';
const TEXT = '#f6f4ff';
const MUTED = 'rgba(246,244,255,0.62)';
const GLASS = 'rgba(255,255,255,0.07)';
const EDGE = 'rgba(255,255,255,0.14)';
const F = {
  display: 'Unbounded_800ExtraBold',
  black: 'Unbounded_900Black',
  body: 'DMSans_400Regular',
  medium: 'DMSans_500Medium',
  bold: 'DMSans_700Bold',
};

// Shared with the Saytwice iPhone keyboard (app/targets/keyboard) through this App Group.
const keyboardStorage = Platform.OS === 'ios' ? new ExtensionStorage('group.ca.notacult.apps.saytwice') : null;
function shareWithKeyboard(values) {
  if (!keyboardStorage) return;
  try { Object.entries(values).forEach(([k, v]) => keyboardStorage.set(k, v)); } catch (e) {}
}

function showKeyboardSetup(isPro, openPaywall) {
  const buttons = [{ text: 'Later', style: 'cancel' }, { text: 'Open Settings', onPress: () => Linking.openSettings().catch(() => {}) }];
  if (!isPro) buttons.splice(1, 0, { text: 'Get Pro', onPress: openPaywall });
  Alert.alert(
    'Saytwice keyboard',
    'Type anywhere with your mood keyboard. Swipe the bar on top to change mood, double-tap it to rewrite what you typed.\n\n'
      + (isPro ? '' : 'Typing is free. Rewriting from the keyboard needs Saytwice Pro.\n\n')
      + 'To turn it on: Settings › General › Keyboard › Keyboards › Add New Keyboard › Saytwice. '
      + 'Then tap Saytwice and turn on Allow Full Access (needed to reach the rewrite server).\n\n'
      + 'Nothing you type is sent until you double-tap the mood bar.',
    buttons,
  );
}

function hasPro(customerInfo) {
  return !!customerInfo?.entitlements?.active?.[PRO_ENTITLEMENT];
}
// True only when Pro came from Apple's test store (TestFlight / sandbox), never for a real App Store buyer.
function sandboxPro(customerInfo) {
  return !!customerInfo?.entitlements?.active?.[PRO_ENTITLEMENT]?.isSandbox;
}

// "Pretend free" (TestFlight only): lets a tester who bought Pro with a test account see the free app again,
// ads included, e.g. to record it for App Review. Remembered between launches.
function loadPretendFree() {
  try { return keyboardStorage && typeof keyboardStorage.get === 'function' && keyboardStorage.get('pretendFree') === '1'; } catch (e) { return false; }
}

// Pair tones into columns of two for the swipeable two-row strip.
const COLUMNS = TONES.reduce((cols, t, i) => {
  if (i % 2 === 0) cols.push([t]); else cols[cols.length - 1].push(t);
  return cols;
}, []);

// --- Screen sizes ----------------------------------------------------------
// The app is one screen with no page scroll, so it adapts to the space it has:
//  - tablets (iPad, Android tablets) get a centred column instead of stretching edge to edge,
//    slightly bigger type, and every tone laid out at once (no swiping) when there's room.
//  - "compact" (small phones like iPhone SE, or the keyboard is up): tighter spacing, smaller headline.
//  - "tight" (small phone with the keyboard up, tablet in landscape with the keyboard up):
//    the headline hides and the tones become one swipeable row, so the conversation stays visible.
const TABLET_MIN_SIDE = 600; // dp; iPad mini is 744, the biggest phones are ~440
const COLUMN_MAX = 640;
function layoutFor(winW, winH, areaH, areaW) {
  const tablet = Math.min(winW, winH) >= TABLET_MIN_SIDE;
  const fit = areaH < 480 ? 'tight' : areaH < 620 ? 'compact' : 'roomy';
  const colW = Math.min(areaW, COLUMN_MAX) - 32; // usable width inside the 16dp side padding
  const perRow = Math.floor((colW + 8) / (128 + 8));
  // Grid shows every tone with no swiping: only when there's width for 4+ per row and height to spare.
  const rows = Math.ceil(TONES.length / Math.max(perRow, 1));
  const grid = perRow >= 4 && fit === 'roomy' && areaH - rows * 66 >= 420;
  // Swipe strip: size tiles so a whole number of them fills the width, so no tile is ever cut off
  // at the screen edge. Two-line tiles need ~104dp, one-line (slim) tiles with a FREE/PRO tag ~140dp.
  const fitTiles = (min) => {
    const n = Math.max(1, Math.floor((colW + 8) / (min + 8)));
    return Math.floor((colW - (n - 1) * 8) / n);
  };
  return {
    tablet, fit, grid,
    gridTileW: grid ? Math.floor((colW - (perRow - 1) * 8) / perRow) : 0,
    stripTileW: fitTiles(fit === 'tight' ? 140 : tablet ? 128 : 104),
    k: tablet ? 1.15 : winW < 360 ? 0.92 : 1, // type scale
  };
}

export default function App() {
  const [fontsLoaded] = useFonts({
    Unbounded_800ExtraBold, Unbounded_900Black, DMSans_400Regular, DMSans_500Medium, DMSans_700Bold,
  });
  useEffect(() => { if (fontsLoaded) SplashScreen.hideAsync().catch(() => {}); }, [fontsLoaded]);
  if (!fontsLoaded) return null;
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const [message, setMessage] = useState('');
  const [original, setOriginal] = useState('');
  const [result, setResult] = useState('');
  const [active, setActive] = useState(TONES[0]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [realPro, setRealPro] = useState(false); // what the store says
  const [testPro, setTestPro] = useState(false); // that Pro is a TestFlight/sandbox purchase
  const [pretendFree, setPretendFree] = useState(loadPretendFree);
  // Everything in the app uses isPro. Pretend free only ever applies to a sandbox (TestFlight) Pro.
  const isPro = realPro && !(pretendFree && testPro);
  const setIsPro = useCallback((v) => setRealPro(v), []);
  const takeInfo = useCallback((info) => { setRealPro(hasPro(info)); setTestPro(sandboxPro(info)); }, []);
  const [proKnown, setProKnown] = useState(false); // ads wait until we know they're not Pro
  const [userId, setUserId] = useState(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [left, setLeft] = useState(null); // { today, credits } from the backend
  const [storeOpen, setStoreOpen] = useState(false);
  const threadRef = useRef(null);
  const pop = useRef(new Animated.Value(1)).current;
  const { width: winW, height: winH } = useWindowDimensions();
  const [area, setArea] = useState({ w: winW, h: winH });
  const L = layoutFor(winW, winH, area.h, area.w);
  const tight = L.fit === 'tight';
  const compact = L.fit !== 'roomy';

  // --- Purchases setup -------------------------------------------------
  useEffect(() => {
    try {
      Purchases.configure({
        apiKey: Platform.OS === 'ios' ? REVENUECAT_IOS_KEY : REVENUECAT_ANDROID_KEY,
      });
      Purchases.getAppUserID().then(setUserId).catch(() => {});
      withTimeout(Purchases.getCustomerInfo()).then(takeInfo).catch(() => {})
        .finally(() => setProKnown(true));
      const listener = takeInfo;
      Purchases.addCustomerInfoUpdateListener(listener);
      return () => Purchases.removeCustomerInfoUpdateListener(listener);
    } catch (e) {
      console.warn('RevenueCat not configured:', e?.message);
      setProKnown(true);
    }
  }, []);

  // --- Ads (free version only) --------------------------------------------
  useEffect(() => { if (proKnown && !isPro) startAds(); }, [proKnown, isPro]);

  // Guests can buy: no sign-in. The paywall shows the store's own price, Restore, and Terms/Privacy
  // (set those links in the RevenueCat paywall editor).
  const [storeBusy, setStoreBusy] = useState(false);
  const busyRef = useRef(false);
  const cancelledRef = useRef(false);
  const busySince = useRef(0);
  const openPaywall = useCallback(async () => {
    // Blocks double taps only. While the paywall or "Connecting…" screen is up nobody can tap the
    // app, so a tap that gets here later means the busy flag is stale: carry on instead of going dead.
    if (busyRef.current && Date.now() - busySince.current < 2000) return false;
    busyRef.current = true;
    busySince.current = Date.now();
    cancelledRef.current = false;
    setStoreBusy(true);
    // Make sure RevenueCat has a Current offering with real packages before showing the paywall,
    // retrying for ~30s because Apple's test store can be slow to wake up.
    const offering = await offeringsWithRetry((o) => (o?.current?.availablePackages?.length ? o.current : null));
    setStoreBusy(false);
    // The person tapped Cancel on the "Connecting to the store" screen: don't pop the paywall later.
    if (cancelledRef.current) { busyRef.current = false; return false; }
    if (!offering) {
      busyRef.current = false;
      return new Promise((resolve) => Alert.alert(
        'Couldn\'t reach the store',
        'Check your connection and try again.',
        [{ text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Try again', onPress: () => resolve(openPaywallRef.current()) }],
      ));
    }
    try {
      const outcome = await RevenueCatUI.presentPaywall({ offering, displayCloseButton: true });
      if (outcome === PAYWALL_RESULT.PURCHASED || outcome === PAYWALL_RESULT.RESTORED) {
        const info = await withTimeout(Purchases.getCustomerInfo());
        setIsPro(hasPro(info));
        return hasPro(info);
      }
    } catch (e) {
      Alert.alert('Store unavailable', e?.message || 'Try again in a moment.');
    } finally {
      busyRef.current = false;
    }
    return false;
  }, []);
  const cancelStore = () => { cancelledRef.current = true; busyRef.current = false; setStoreBusy(false); };
  const openPaywallRef = useRef(openPaywall);
  openPaywallRef.current = openPaywall;

  // "What you get with Pro" sheet, shown before the paywall. Resolves true if they end up Pro.
  const [proSheetOpen, setProSheetOpen] = useState(false);
  const proResolve = useRef(null);
  const finishProSheet = (unlocked) => { const r = proResolve.current; proResolve.current = null; if (r) r(unlocked); };
  // Never refuses to open: an older unanswered ask is just closed as "not bought", so nothing
  // can get stuck and leave Unlock all / Pro tones dead.
  const goPro = useCallback(() => {
    finishProSheet(false);
    return new Promise((resolve) => { proResolve.current = resolve; setProSheetOpen(true); });
  }, []);
  const closeProSheet = () => { setProSheetOpen(false); finishProSheet(false); };
  const seePlans = () => {
    const resolve = proResolve.current;
    proResolve.current = null;
    setProSheetOpen(false);
    // The sheet is an in-app overlay (no native modal to wait for); a short beat lets it unmount first.
    setTimeout(() => {
      openPaywallRef.current().then((ok) => resolve && resolve(!!ok), () => resolve && resolve(false));
    }, 150);
  };

  // Hidden status screen: tap the logo 7 times. Shows why ads or the store might not be working.
  const logoTaps = useRef({ n: 0, t: 0 });
  const onLogoTap = () => {
    const now = Date.now();
    const lt = logoTaps.current;
    lt.n = now - lt.t < 1500 ? lt.n + 1 : 1;
    lt.t = now;
    if (lt.n < 7) return;
    lt.n = 0;
    const buttons = [{ text: 'OK' }];
    if (testPro) {
      buttons.push({
        text: pretendFree ? 'Turn Pro back on' : 'Pretend free (TestFlight)',
        onPress: () => {
          const next = !pretendFree;
          setPretendFree(next);
          shareWithKeyboard({ pretendFree: next ? '1' : '0' });
        },
      });
    }
    Alert.alert('Status', `${adStatus()}\n\nPro: ${realPro ? `yes${testPro ? ' (test purchase)' : ''}` : 'no'}${pretendFree && testPro ? ', pretending free' : ''}\nStore: ${getLastStoreError() || 'no problems'}\nUser: ${userId || 'unknown'}`, buttons);
  };

  // --- Rewrites left -----------------------------------------------------
  const refreshLeft = useCallback(async () => {
    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: true, userId, pretendFree: !isPro || undefined }),
      });
      const data = await res.json();
      if (data?.left) setLeft(data.left);
    } catch (e) {}
  }, [userId, isPro]);

  useEffect(() => { if (userId) refreshLeft(); }, [userId, isPro, refreshLeft]);

  // Coming back to the app (next day, or after rewriting from the keyboard): refresh what's left.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active' && userId) refreshLeft(); });
    return () => sub.remove();
  }, [userId, refreshLeft]);

  // The keyboard reads these to rewrite with the same account, Pro status and limits as the app.
  useEffect(() => { shareWithKeyboard({ apiUrl: API_URL, isPro: isPro ? 1 : 0 }); }, [isPro]);
  useEffect(() => { if (userId) shareWithKeyboard({ userId }); }, [userId]);

  // Restore lives on the paywall screen (RevenueCat paywalls include a Restore button).

  // --- Rewrite ---------------------------------------------------------
  const rewrite = useCallback(async (tone) => {
    if (loading) return;
    if (!message.trim()) { setError('Type a message first.'); return; }
    // `pro` is local: if they buy Pro (or restore) right here, this same rewrite must treat them as Pro
    // (no ad, no second paywall), even though `isPro` in this function is still the old value.
    let pro = isPro;
    if (!tone.free && !pro) {
      const unlocked = await goPro();
      if (!unlocked) return;
      pro = true;
    }

    Haptics.selectionAsync().catch(() => {});
    // Free users: every few rewrites a full-screen ad plays while the AI writes (none if they're out of rewrites).
    if (!pro && proKnown && !(left && left.today <= 0 && left.credits <= 0)) adForRewrite();
    setActive(tone);
    setOriginal(message.trim());
    setLoading(true);
    setResult('');
    setError('');
    setCopied(false);
    setConfirming(false);

    // Never spin forever: give up after 30s (the server itself stops at about 26s).
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30000);
    try {
      let res;
      try {
        res = await fetch(API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: message.trim(), tone: tone.id, userId, pretendFree: !pro || undefined }),
          signal: abort.signal,
        });
      } catch (e) {
        // Offline, or no answer in time. (fetch's own text is "Network request failed".)
        throw new Error(abort.signal.aborted
          ? 'That took too long. Check your connection and try again.'
          : 'No connection. Check your internet and try again.');
      }
      const data = await res.json().catch(() => ({}));
      if (res.status === 402) {
        // The phone says Pro but the server couldn't confirm it yet (e.g. a purchase seconds ago).
        // Showing the paywall again here just traps a paying user, so explain instead.
        if (pro) { setOriginal(''); setError('Couldn\'t confirm your Pro yet. Try again in a moment.'); return; }
        setOriginal('');
        await openPaywall();
        return;
      }
      if (data?.code === 'limit') {
        setLeft(data.left);
        setOriginal('');
        setError(data.error);
        setStoreOpen(true);
        return;
      }
      if (!res.ok) throw new Error(data?.error || 'Something went wrong');
      if (data.left) setLeft(data.left);
      setResult(data.text);
      pop.setValue(0);
      Animated.spring(pop, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true }).start();
    } catch (e) {
      setOriginal('');
      setError(e.message || 'Check your connection and try again.');
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  }, [message, isPro, proKnown, left, userId, openPaywall, goPro, loading, pop]);

  // --- Copy ------------------------------------------------------------
  const doCopy = useCallback(async () => {
    await Clipboard.setStringAsync(result);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setConfirming(false);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, [result]);

  const onCopy = useCallback(() => {
    if (active.confirm) setConfirming(true); else doCopy();
  }, [active, doCopy]);

  const scrollToEnd = () => threadRef.current?.scrollToEnd({ animated: true });

  return (
    <View style={{ flex: 1, backgroundColor: '#07070c' }}>
      <MoodBackground a={active.a} b={active.b} />
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar style="light" />
        <KeyboardAvoidingView
          style={styles.app}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View
            style={[styles.column, compact && styles.columnCompact, L.tablet && styles.columnTablet]}
            onLayout={(e) => {
              const { width: w, height: h } = e.nativeEvent.layout;
              setArea((a) => (Math.round(w) === a.w && Math.round(h) === a.h ? a : { w: Math.round(w), h: Math.round(h) }));
            }}
          >
            {/* header */}
            <View style={styles.header}>
              <Text onPress={onLogoTap} suppressHighlighting style={[styles.logo, { fontSize: 22 * L.k }]}>SAY<Text style={{ color: active.a }}>TWICE</Text></Text>
              <View style={styles.headerRight}>
              {Platform.OS === 'ios' && (
                <TouchableOpacity onPress={() => showKeyboardSetup(isPro, goPro)} style={[styles.pill, styles.pillPro]} accessibilityLabel="Set up the Saytwice keyboard">
                  <Text style={styles.pillProText}>{winW < 380 ? '⌨️' : '⌨️ Keyboard'}</Text>
                </TouchableOpacity>
              )}
              {isPro ? (
                <TouchableOpacity onPress={() => setStoreOpen(true)} style={[styles.pill, styles.pillPro]}>
                  <Text style={styles.pillProText}>Pro ✓</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity onPress={goPro} style={styles.pill}>
                  <Text style={styles.pillText}>Unlock all</Text>
                </TouchableOpacity>
              )}
              </View>
            </View>

            {!tight && (
              <Text style={[styles.hero, { fontSize: (compact ? 24 : 30) * L.k }]} numberOfLines={1} adjustsFontSizeToFit>
                Say {active.noIt ? '' : 'it '}<Text style={{ color: active.a }}>{active.word}</Text>.
              </Text>
            )}

            {/* conversation */}
            <ScrollView
              ref={threadRef}
              style={styles.thread}
              contentContainerStyle={styles.threadContent}
              onContentSizeChange={scrollToEnd}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {!original && !loading ? (
                <View style={styles.empty}>
                  <Text style={[styles.emptyTitle, { fontSize: 17 * L.k }]}>Type what you want to say,</Text>
                  <Text style={[styles.emptyTitle, { fontSize: 17 * L.k }]}>then tap a tone.</Text>
                  <Text style={[styles.emptySub, { fontSize: 14 * L.k }]}>Your rewrite shows up here, ready to copy.</Text>
                </View>
              ) : (
                <>
                  <Text style={styles.chip}>{active.emoji}  {active.label.toUpperCase()}</Text>
                  <View style={styles.origBubble}>
                    <Text style={[styles.origText, L.tablet && { fontSize: 16, lineHeight: 22 }]}>{original}</Text>
                  </View>
                  {loading ? (
                    <LinearGradient colors={[active.a, active.b]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.typing}>
                      <TypingDots />
                    </LinearGradient>
                  ) : result ? (
                    <>
                      <Animated.View style={{ alignSelf: 'flex-end', maxWidth: '86%', transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }], opacity: pop }}>
                        <LinearGradient colors={[active.a, active.b]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.outBubble}>
                          <Text style={[styles.outText, L.tablet && { fontSize: 18, lineHeight: 25 }]} selectable>{result}</Text>
                        </LinearGradient>
                      </Animated.View>
                      <View style={styles.actions}>
                        <Text style={styles.status}>Ready to send</Text>
                        <TouchableOpacity onPress={onCopy} style={[styles.copy, copied && styles.copyDone]}>
                          <Text style={styles.copyText}>{copied ? 'COPIED ✓' : 'COPY'}</Text>
                        </TouchableOpacity>
                      </View>
                      {confirming && (
                        <View style={styles.confirm}>
                          <Text style={styles.confirmText}><Text style={{ fontFamily: F.bold }}>You sure? 🔥</Text> This one might start a fire.</Text>
                          <View style={styles.confirmRow}>
                            <TouchableOpacity style={styles.confirmBtn} onPress={() => setConfirming(false)}>
                              <Text style={styles.confirmBtnText}>Cool off</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={[styles.confirmBtn, styles.danger]} onPress={doCopy}>
                              <Text style={[styles.confirmBtnText, { color: INK }]}>Copy it</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}
                    </>
                  ) : null}
                </>
              )}
              {!!error && <Text style={styles.error}>{error}</Text>}
            </ScrollView>

            {/* tone strip */}
            <View style={styles.stripHead}>
              {left ? (
                <TouchableOpacity onPress={() => setStoreOpen(true)} hitSlop={8}>
                  <Text style={styles.stripLabel}>
                    {left.today} LEFT TODAY{left.credits ? ` + ${left.credits}` : ''}  ·  <Text style={{ color: active.a }}>GET MORE</Text>
                  </Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.stripLabel}>TAP A TONE</Text>
              )}
              {!L.grid && <Text style={styles.stripLabel}>SWIPE →</Text>}
            </View>
            {L.grid ? (
              <View style={styles.grid}>
                {TONES.map((t) => (
                  <ToneTile key={t.id} tone={t} active={t.id === active.id} width={L.gridTileW} big={L.tablet}
                    locked={!t.free && !isPro} showFree={t.free && !isPro}
                    disabled={loading} onPress={() => rewrite(t)} />
                ))}
              </View>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.strip}
                contentContainerStyle={styles.stripContent}
                snapToInterval={L.stripTileW + 8}
                decelerationRate="fast"
                keyboardShouldPersistTaps="always"
              >
                {(tight ? TONES.map((t) => [t]) : COLUMNS).map((col, ci) => (
                  <View key={ci} style={styles.col}>
                    {col.map((t) => (
                      <ToneTile key={t.id} tone={t} active={t.id === active.id} width={L.stripTileW} slim={tight} short={compact} big={L.tablet}
                        locked={!t.free && !isPro} showFree={t.free && !isPro}
                        disabled={loading} onPress={() => rewrite(t)} />
                    ))}
                  </View>
                ))}
              </ScrollView>
            )}

            {/* composer */}
            <View style={styles.composer}>
              <TextInput
                style={[styles.input, tight && { maxHeight: 62 }, L.tablet && { fontSize: 18 }]}
                multiline
                placeholder="Type it how you feel it…"
                placeholderTextColor={MUTED}
                value={message}
                onChangeText={(t) => { setMessage(t.slice(0, MAX_CHARS)); if (error) setError(''); }}
                selectionColor={active.a}
              />
              {!!message && (
                <Pressable onPress={() => setMessage('')} style={styles.clear} hitSlop={8}>
                  <Text style={styles.clearText}>✕</Text>
                </Pressable>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      {storeBusy && (
        <View style={styles.busy} pointerEvents="auto">
          <ActivityIndicator color={TEXT} />
          <Text style={styles.busyText}>Connecting to the store…</Text>
          <TouchableOpacity onPress={cancelStore} style={styles.busyCancel} hitSlop={12}>
            <Text style={styles.busyCancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}
      <Store
        visible={storeOpen}
        onClose={() => setStoreOpen(false)}
        isPro={isPro}
        left={left}
        accent={active.a}
        onBought={async () => { await refreshLeft(); setError(''); }}
        onGoPro={goPro}
      />
      <ProSheet
        visible={proSheetOpen}
        accent={active.a}
        onClose={closeProSheet}
        onSeePlans={seePlans}
        onRestored={() => { setIsPro(true); setProSheetOpen(false); finishProSheet(true); }}
      />
    </View>
  );
}

function ToneTile({ tone, active, locked, showFree, disabled, onPress, width, slim, short, big }) {
  const scale = useRef(new Animated.Value(1)).current;
  const pressIn = () => Animated.timing(scale, { toValue: 0.94, duration: 90, useNativeDriver: true }).start();
  const pressOut = () => Animated.spring(scale, { toValue: 1, friction: 4, useNativeDriver: true }).start();
  // slim: one-line tile (emoji beside the name) for when the keyboard leaves little room.
  const size = [
    width ? { width } : big ? { width: 136 } : null,
    slim ? styles.tileSlim : short ? { height: 52, paddingVertical: 6 } : big ? { height: 64 } : null,
  ];
  const inner = (
    <>
      <Text style={[styles.tileEmoji, slim && styles.tileEmojiSlim, locked && { opacity: 0.5 }]}>{tone.emoji}</Text>
      <Text style={[styles.tileName, big && { fontSize: 14 }, active && { color: INK }, locked && { color: MUTED }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{tone.label}</Text>
      {showFree && <View style={[styles.tag, slim && styles.tagSlim, styles.tagFree]}><Text style={styles.tagFreeText}>FREE</Text></View>}
      {locked && <View style={[styles.tag, slim && styles.tagSlim, styles.tagLock]}><Text style={styles.tagLockText}>PRO</Text></View>}
    </>
  );
  return (
    <Pressable onPress={onPress} onPressIn={pressIn} onPressOut={pressOut} disabled={disabled}>
      <Animated.View style={{ transform: [{ scale }] }}>
        {active ? (
          <LinearGradient colors={[tone.a, tone.b]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.tile, ...size, styles.tileActive]}>
            {inner}
          </LinearGradient>
        ) : (
          <View style={[styles.tile, ...size]}>{inner}</View>
        )}
      </Animated.View>
    </Pressable>
  );
}

function TypingDots() {
  const dots = [useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current];
  useEffect(() => {
    const anims = dots.map((d, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 150),
      Animated.timing(d, { toValue: 1, duration: 300, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(d, { toValue: 0, duration: 300, useNativeDriver: true }),
      Animated.delay(300 - i * 150),
    ])));
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flexDirection: 'row', gap: 5 }}>
      {dots.map((d, i) => (
        <Animated.View key={i} style={[styles.dot, {
          opacity: d.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.9] }),
          transform: [{ translateY: d.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }) }],
        }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1 },
  busy: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', gap: 12 },
  busyText: { fontFamily: F.medium, fontSize: 15, color: TEXT },
  busyCancel: { marginTop: 8, paddingHorizontal: 22, paddingVertical: 10, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.12)' },
  busyCancelText: { fontFamily: F.medium, fontSize: 15, color: TEXT },
  column: { flex: 1, width: '100%', maxWidth: COLUMN_MAX, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, gap: 12 },
  columnCompact: { gap: 8, paddingTop: 4 },
  columnTablet: { paddingTop: 16, paddingBottom: 16 },

  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logo: { fontFamily: F.black, fontSize: 22, color: TEXT, letterSpacing: -0.8 },
  pill: { backgroundColor: TEXT, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 8 },
  pillText: { fontFamily: F.bold, fontSize: 13, color: INK },
  pillPro: { backgroundColor: GLASS, borderWidth: 1, borderColor: EDGE },
  pillProText: { fontFamily: F.bold, fontSize: 13, color: TEXT },
  hero: { fontFamily: F.display, fontSize: 30, color: TEXT, letterSpacing: -1 },

  thread: { flex: 1 },
  threadContent: { flexGrow: 1, justifyContent: 'flex-end', gap: 8, paddingVertical: 4 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  emptyTitle: { fontFamily: F.medium, fontSize: 17, color: TEXT, textAlign: 'center' },
  emptySub: { fontFamily: F.body, fontSize: 14, color: MUTED, textAlign: 'center', marginTop: 8 },
  chip: { alignSelf: 'center', fontFamily: F.bold, fontSize: 11, letterSpacing: 1.5, color: MUTED },
  origBubble: {
    alignSelf: 'flex-end', maxWidth: '86%', backgroundColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 14, paddingVertical: 10,
    borderTopLeftRadius: 22, borderTopRightRadius: 22, borderBottomLeftRadius: 22, borderBottomRightRadius: 6,
  },
  origText: { fontFamily: F.body, fontSize: 14, lineHeight: 20, color: MUTED, textDecorationLine: 'line-through' },
  outBubble: {
    paddingHorizontal: 14, paddingVertical: 10,
    borderTopLeftRadius: 22, borderTopRightRadius: 22, borderBottomLeftRadius: 22, borderBottomRightRadius: 6,
  },
  outText: { fontFamily: F.medium, fontSize: 16, lineHeight: 22, color: INK },
  typing: { alignSelf: 'flex-end', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 14 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: INK },
  actions: { alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: 10 },
  status: { fontFamily: F.body, fontSize: 11, color: MUTED },
  copy: { backgroundColor: TEXT, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9 },
  copyDone: { backgroundColor: '#7df0a4' },
  copyText: { fontFamily: F.display, fontSize: 12, letterSpacing: 0.6, color: INK },
  confirm: { backgroundColor: 'rgba(255,80,40,0.14)', borderWidth: 1, borderColor: 'rgba(255,110,70,0.6)', borderRadius: 18, padding: 12, gap: 10 },
  confirmText: { fontFamily: F.body, fontSize: 14, color: TEXT },
  confirmRow: { flexDirection: 'row', gap: 8 },
  confirmBtn: { flex: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center', borderWidth: 1, borderColor: EDGE, backgroundColor: GLASS },
  confirmBtnText: { fontFamily: F.bold, fontSize: 14, color: TEXT },
  danger: { backgroundColor: '#ff5a36', borderColor: '#ff5a36' },
  error: { alignSelf: 'center', textAlign: 'center', fontFamily: F.body, fontSize: 13, color: '#ffb4a3' },

  stripHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: -4 },
  stripLabel: { fontFamily: F.bold, fontSize: 11, letterSpacing: 1.6, color: MUTED },
  // The strip stays inside the side padding, so tiles are never shown cut off at the screen edge.
  strip: { flexGrow: 0 },
  stripContent: { gap: 8 },
  col: { gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    width: 120, height: 58, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 8,
    justifyContent: 'space-between', backgroundColor: GLASS, borderWidth: 1, borderColor: EDGE,
  },
  tileActive: { borderColor: 'transparent' },
  tileSlim: { paddingHorizontal: 12, height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 6, paddingVertical: 0 },
  tileEmojiSlim: { fontSize: 16, lineHeight: 20 },
  tileEmoji: { fontSize: 20, lineHeight: 23 },
  tileName: { fontFamily: F.bold, fontSize: 12.5, color: TEXT },
  tag: { position: 'absolute', top: 7, right: 7, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 2 },
  tagSlim: { position: 'relative', top: 0, right: 0 },
  tagFree: { backgroundColor: TEXT },
  tagFreeText: { fontFamily: F.bold, fontSize: 8, letterSpacing: 0.8, color: INK },
  tagLock: { backgroundColor: 'rgba(0,0,0,0.35)' },
  tagLockText: { fontFamily: F.bold, fontSize: 8, letterSpacing: 0.8, color: MUTED },

  composer: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8,
    backgroundColor: GLASS, borderWidth: 1, borderColor: EDGE, borderRadius: 24,
    paddingLeft: 16, paddingRight: 8, paddingVertical: 8,
  },
  input: { flex: 1, maxHeight: 96, minHeight: 34, fontFamily: F.body, fontSize: 16, color: TEXT, paddingTop: 7, paddingBottom: 7 },
  clear: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' },
  clearText: { color: MUTED, fontSize: 15 },
});
