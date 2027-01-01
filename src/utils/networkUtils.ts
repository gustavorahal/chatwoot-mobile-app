import type { NetInfoState } from '@react-native-community/netinfo';

/** Wi-Fi without internet counts as offline. Both fields are null while still unknown. */
export const isOffline = ({ isConnected, isInternetReachable }: NetInfoState) =>
  isConnected === false || isInternetReachable === false;
