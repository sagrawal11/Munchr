import React, { useState, useEffect, useRef } from 'react';
import { suggest } from '../../lib/matcher';
import { getProductLabel } from '../data/productCategories';
import ProductImage from './ProductImage';
import Icon from './Icon';
import { getBuildingImage } from '../utils/productImages';
import './SearchBar.css';

// term: the submitted search, so the box shows what the results are for (a saved item, a correction or a shared link
// runs a search the student didn't type). onClear: the x button.
function SearchBar({ onSearch, onClear, term = '', inputRef, clearTrigger, machines = [] }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const suggestionsRef = useRef(null);

  // Clear search when clearTrigger changes
  useEffect(() => {
    if (clearTrigger) {
      setSearchTerm('');
      setSuggestions([]);
      setShowSuggestions(false);
      setSelectedIndex(-1);
    }
  }, [clearTrigger]);

  useEffect(() => {
    setSearchTerm(term);
    setShowSuggestions(false);
  }, [term]);

  // Update suggestions when the term or the catalog changes (a live sync refreshes them without a reload). They open
  // only while the student types, never after a search fills the box.
  useEffect(() => {
    setSuggestions(searchTerm.trim().length >= 2 ? suggest(searchTerm, machines) : []);
    setSelectedIndex(-1);
  }, [searchTerm, machines]);

  // Handle keyboard navigation
  const handleKeyDown = (e) => {
    if (!showSuggestions) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedIndex(prev =>
          prev < suggestions.length - 1 ? prev + 1 : prev
        );
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedIndex(prev => prev > 0 ? prev - 1 : -1);
        break;
      case 'Enter':
        e.preventDefault();
        if (selectedIndex >= 0 && suggestions[selectedIndex]) {
          selectSuggestion(suggestions[selectedIndex]);
        } else {
          handleSubmit(e);
        }
        break;
      case 'Escape':
        setShowSuggestions(false);
        setSelectedIndex(-1);
        break;
      default:
        break;
    }
  };

  const handleInputChange = (e) => {
    setSearchTerm(e.target.value);
    setShowSuggestions(true);
  };

  const handleInputFocus = () => {
    if (suggestions.length > 0) {
      setShowSuggestions(true);
    }
  };

  const handleInputBlur = () => {
    // Delay hiding suggestions to allow for clicks
    setTimeout(() => {
      setShowSuggestions(false);
      setSelectedIndex(-1);
    }, 150);
  };

  const selectSuggestion = (suggestion) => {
    setSearchTerm(suggestion.value);
    setShowSuggestions(false);
    setSelectedIndex(-1);
    inputRef?.current?.blur(); // put the phone keyboard away so the results show
    onSearch(suggestion.value, { type: suggestion.type, id: suggestion.id });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSearch(searchTerm);
    setShowSuggestions(false);
    setSelectedIndex(-1);
    inputRef?.current?.blur();
  };

  const clear = () => {
    setSearchTerm('');
    setShowSuggestions(false);
    onClear?.();
    inputRef?.current?.focus();
  };

  return (
    <div className="search-container-wrapper">
      <form className="search-bar" role="search" onSubmit={handleSubmit}>
        <button type="submit" className="search-icon-btn" aria-label="Search"><Icon name="search" /></button>
        <input
          type="text"
          enterKeyHint="search"
          placeholder="Search snacks, drinks or buildings"
          value={searchTerm}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onFocus={handleInputFocus}
          onBlur={handleInputBlur}
          className="search-input"
          ref={inputRef}
          aria-label="Search snacks, drinks or buildings"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showSuggestions && suggestions.length > 0}
          aria-controls="search-suggestions"
          aria-activedescendant={showSuggestions && selectedIndex >= 0 ? `suggestion-${selectedIndex}` : undefined}
          autoComplete="off"
        />
        {searchTerm && <button type="button" className="search-icon-btn" aria-label="Clear search" onClick={clear}><Icon name="x" /></button>}
      </form>

      {showSuggestions && suggestions.length > 0 && (
        <div className="suggestions-container" ref={suggestionsRef}>
          <ul className="suggestions-list" id="search-suggestions" role="listbox" aria-label="Suggestions">
            {suggestions.map((suggestion, index) => (
              <li
                key={suggestion.type + '-' + suggestion.id}
                id={`suggestion-${index}`}
                role="option"
                aria-selected={index === selectedIndex}
                className={`suggestion-item ${index === selectedIndex ? 'selected' : ''}`}
                onClick={() => selectSuggestion(suggestion)}
                onMouseEnter={() => setSelectedIndex(index)}
              >
                <div className="suggestion-content">
                  {suggestion.type === 'product' ? (
                    <ProductImage
                      productName={suggestion.value}
                      size="small"
                      className="suggestion-image"
                    />
                  ) : (
                    getBuildingImage(suggestion.value)
                      ? <img src={getBuildingImage(suggestion.value)} alt="" className="suggestion-image"
                          style={{ width: 32, height: 32, borderRadius: 6, objectFit: 'cover', background: '#e5e7eb' }} />
                      : <span className="suggestion-image" aria-hidden="true"
                          style={{ display: 'inline-block', width: 32, height: 32, borderRadius: 6, background: '#e5e7eb', flexShrink: 0 }} />
                  )}
                  <span className="suggestion-text">
                    {suggestion.value}
                    {suggestion.alias ? (
                      <span className="suggestion-alias"> ({suggestion.alias})</span>
                    ) : null}
                  </span>
                  <span className="suggestion-type">{suggestion.type === 'building' ? 'Building' : getProductLabel(suggestion.value)}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default SearchBar;