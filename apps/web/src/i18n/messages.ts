// Every file in messages/en/ is one next-intl namespace: the file name is the namespace and
// the file content is its object. A new feature adds its file here (messages.test.ts checks).
import Analytics from '../../messages/en/Analytics.json';
import App from '../../messages/en/App.json';
import Approvals from '../../messages/en/Approvals.json';
import Campaigns from '../../messages/en/Campaigns.json';
import Common from '../../messages/en/Common.json';
import Compliance from '../../messages/en/Compliance.json';
import Export from '../../messages/en/Export.json';
import Inbox from '../../messages/en/Inbox.json';
import LeadDetail from '../../messages/en/LeadDetail.json';
import Leads from '../../messages/en/Leads.json';
import Learning from '../../messages/en/Learning.json';
import Nav from '../../messages/en/Nav.json';
import Overview from '../../messages/en/Overview.json';
import Placeholder from '../../messages/en/Placeholder.json';
import Settings from '../../messages/en/Settings.json';
import SignIn from '../../messages/en/SignIn.json';
import System from '../../messages/en/System.json';

export const messages = {
  Analytics,
  App,
  Approvals,
  Campaigns,
  Common,
  Compliance,
  Export,
  Inbox,
  LeadDetail,
  Leads,
  Learning,
  Nav,
  Overview,
  Placeholder,
  Settings,
  SignIn,
  System,
};

export type Messages = typeof messages;

export function getMessages(): Messages {
  return messages;
}
