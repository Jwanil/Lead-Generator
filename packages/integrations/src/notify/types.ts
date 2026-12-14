/** never email bodies or Places content */
export interface Notification {
  title: string;
  text: string;
  url?: string;
}
export interface Notifier {
  notify(n: Notification): Promise<void>;
}
