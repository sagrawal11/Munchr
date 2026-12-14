import React from 'react';
import ProductImage from './ProductImage';
import './VendingMachineItemCard.css';

// stock: optional { state, text } for this product at this machine (lib/stockState.js).
const VendingMachineItemCard = ({ product, machine, stock }) => {
  return (
    <div className="vm-item-card">
      <ProductImage productName={product} size="medium" className="vm-item-image" />
      <div className="vm-item-info">
        <div className="vm-item-name">{product}</div>
        {stock && <div className={`stock-label stock-${stock.state}`}>{stock.text}</div>}
        <div className="vm-item-location">
          <span className="vm-item-building">{machine.building}</span>
          {machine.floor && <span className="vm-item-floor">, {machine.floor}</span>}
        </div>
        {machine.notes && <div className="vm-item-notes">{machine.notes}</div>}
      </div>
    </div>
  );
};

export default VendingMachineItemCard; 