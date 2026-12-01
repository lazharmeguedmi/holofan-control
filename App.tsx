import { StatusBar } from 'expo-status-bar';
import React, { useState } from 'react';
import { SafeAreaView } from 'react-native';
import { ConnectScreen, Connected } from './src/ui/ConnectScreen';
import { FanScreen } from './src/ui/FanScreen';
import { StudioScreen } from './src/ui/StudioScreen';
import { s } from './src/ui/theme';

export default function App() {
  const [conn, setConn] = useState<Connected | null>(null);
  const [studio, setStudio] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const disconnect = () => {
    conn?.driver.close();
    setConn(null);
  };

  let screen;
  if (studio) {
    screen = (
      <StudioScreen
        driver={conn?.driver}
        onClose={() => {
          setStudio(false);
          setRefreshKey((k) => k + 1);
        }}
      />
    );
  } else if (conn) {
    screen = <FanScreen key={conn.driver.host + conn.driver.family} conn={conn} refreshKey={refreshKey} onDisconnect={disconnect} onOpenStudio={() => setStudio(true)} />;
  } else {
    screen = <ConnectScreen onConnected={setConn} onOpenStudio={() => setStudio(true)} />;
  }

  return (
    <SafeAreaView style={s.screen}>
      <StatusBar style="light" />
      {screen}
    </SafeAreaView>
  );
}
