import { t } from "./i18n";

const PORTAL_START_ERROR = "组织登录服务未能启动。请检查管理后台地址和网络连接。";

export function organizationConnectionMessage(message: string | undefined): string | undefined {
  return message === PORTAL_START_ERROR ? t("organization.portalUnavailable") : message;
}
