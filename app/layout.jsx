import '@fontsource-variable/vazirmatn';
import './styles.css';

export const metadata = {
  title: 'میز طلا | تحلیل اونس جهانی',
  description: 'داشبورد تحلیل اونس جهانی طلا، نفت، اخبار اقتصادی و بک‌تست',
};

export default function RootLayout({ children }) {
  return <html lang="fa" dir="rtl"><body>{children}</body></html>;
}
