import {
  ConsoleDrawer,
  useConsoleDrawerControls,
  type ConsoleDrawerControls,
  type ConsoleDrawerProps,
} from "../../../components/console/ConsoleDrawer";

export type OfferDrawerControls = ConsoleDrawerControls;
export type OfferDrawerProps = ConsoleDrawerProps;

/** 获取当前商品/报价抽屉的统一关闭控制器（触发未保存脏表单二次确认）。 */
export const useOfferDrawerControls = useConsoleDrawerControls;

/** 商家商品与报价抽屉统一封装（委托至全后台统一二维关闭状态机 `ConsoleDrawer`）。 */
export const OfferDrawer = ConsoleDrawer;
