import React from 'react';
import ShopFeed from './ProductFeed/ShopFeed.jsx';   
import GuestFeed from './ProductFeed/GuestFeed.jsx'; 

export default function ProductFeed(props) {
  const rawShop = props.user?.primaryShop;
  const shopId = typeof rawShop === 'object' ? rawShop?._id : rawShop;

  if (shopId) {
    return <ShopFeed key={shopId} {...props} />;
  }

  return <GuestFeed {...props} />;
}
