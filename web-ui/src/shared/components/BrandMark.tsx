// 与浏览器标签共用圆更图标，深色背景下由 SVG 增强轮廓对比度。
export function BrandMark({ className }: { className?: string }) {
  return <img alt="" className={className} src="/hopfort.svg" />;
}
